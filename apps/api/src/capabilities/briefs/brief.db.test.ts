import { randomUUID } from "node:crypto";
import type { AiRouter } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type { BriefView } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

// the AI is off in these tests: every deal gets its rules sentence
const ai = { run: async () => ({ ok: false, error: "provider_error", callId: null }) } as unknown as AiRouter;

describe.skipIf(!enabled)("brief (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Brief tests')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { ws, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const getBrief = (cookie: string) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session }, briefs: { pool, ai } }).request("/briefs/today", {
      headers: { cookie },
    });

  const brief = async (cookie: string): Promise<BriefView> => {
    const res = await getBrief(cookie);
    expect(res.status).toBe(200);
    return (await res.json()) as BriefView;
  };

  // a deal created 60 days ago, last edited `updatedDays` ago; returns its id
  const addDeal = async (ws: string, name: string, updatedDays: number, contactId: string | null = null) =>
    (
      await pool.query<{ id: string }>(
        `insert into deals (workspace_id, name, contact_id, created_at, updated_at)
         values ($1, $2, $3, now() - interval '60 days', now() - make_interval(days => $4)) returning id`,
        [ws, name, contactId, updatedDays],
      )
    ).rows[0]?.id as string;

  const addNote = (ws: string, dealId: string, days: number) =>
    pool.query("insert into notes (workspace_id, body, deal_id, created_at) values ($1, 'note', $2, now() - make_interval(days => $3))", [
      ws,
      dealId,
      days,
    ]);

  const addTask = (ws: string, dealId: string, title: string, due: Date | null, completed: boolean) =>
    pool.query(
      "insert into tasks (workspace_id, title, deal_id, due_at, completed_at) values ($1, $2, $3, $4, $5)",
      [ws, title, dealId, due, completed ? new Date() : null],
    );

  const addContact = async (ws: string, email: string) =>
    (
      await pool.query<{ id: string }>("insert into contacts (workspace_id, first_name, email) values ($1, 'Pat', $2) returning id", [ws, email])
    ).rows[0]?.id as string;

  const addMail = (ws: string, sender: string, days: number) =>
    pool.query(
      `insert into capture_items (workspace_id, source_id, sender, subject, status, kind, sender_verdict, thread_verdict, received_at, released_at)
       values ($1, $2, $3, 'Hello', 'released', 'business', 'allow', 'allow', now() - make_interval(days => $4), now())`,
      [ws, randomUUID(), sender, days],
    );

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("BRF-01 overdue and due-today tasks are listed in order", async () => {
    const { ws, cookie } = await newWorkspace();
    const deal = await addDeal(ws, "Task deal", 1);
    await addNote(ws, deal, 1);
    const now = new Date();
    const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const overdue = new Date(now.getTime() - 2 * 86400000);
    const today = new Date(dayStart + 23 * 3600000 + 59 * 60000); // 23:59 UTC today, before the end of today
    const tomorrow = new Date(dayStart + 86400000 + 30 * 60000); // 00:30 UTC tomorrow
    await addTask(ws, deal, "Overdue task", overdue, false);
    await addTask(ws, deal, "Due today task", today, false);
    await addTask(ws, deal, "Due tomorrow task", tomorrow, false);
    await addTask(ws, deal, "Completed overdue task", overdue, true);
    await addTask(ws, deal, "No due time task", null, false);

    const body = await brief(cookie);
    expect(body.tasks.map((t) => t.title)).toEqual(["Overdue task", "Due today task"]);
    expect(body.tasks[0]).toMatchObject({ dealId: deal, contactId: null, companyId: null });
    expect(Number.isNaN(Date.parse(body.tasks[0]?.dueAt ?? ""))).toBe(false);
  });

  it("BRF-02 an old last activity is flagged and a recent mail clears it", async () => {
    const { ws, cookie } = await newWorkspace();
    const a = await addDeal(ws, "Deal A", 2, await addContact(ws, `a-${randomUUID()}@client.test`));
    await addNote(ws, a, 20);
    const emailB = `b-${randomUUID()}@client.test`;
    const b = await addDeal(ws, "Deal B", 2, await addContact(ws, emailB));
    await addNote(ws, b, 20);
    await addMail(ws, `Bee <${emailB}>`, 2);

    const body = await brief(cookie);
    expect(body.atRisk.map((d) => d.id)).toEqual([a]);
    expect(body.atRisk[0]?.reasons).toEqual(["no_activity"]);
    expect(body.atRisk[0]?.lastActivity?.kind).toBe("note");
    expect(body.atRisk[0]?.reasonSource).toBe("rules");
    expect(body.truncated).toBe(false);
  });

  it("BRF-04 an overdue open task flags the deal", async () => {
    const { ws, cookie } = await newWorkspace();
    const yesterday = new Date(Date.now() - 86400000);
    const open = await addDeal(ws, "Open overdue", 1);
    await addNote(ws, open, 1);
    await addTask(ws, open, "Chase", yesterday, false);
    const done = await addDeal(ws, "Done overdue", 1);
    await addNote(ws, done, 1);
    await addTask(ws, done, "Chased", yesterday, true);

    const body = await brief(cookie);
    expect(body.atRisk.map((d) => d.id)).toEqual([open]);
    expect(body.atRisk[0]?.reasons).toEqual(["overdue_tasks"]);
  });

  it(
    "BRF-05 mail-cleared deals do not hide an at-risk deal past the cap",
    async () => {
      const { ws, cookie } = await newWorkspace();
      // 201 contacts, each with a deal edited 5 days ago, a 20-day-old note and released mail 2 days ago
      await pool.query(
        "insert into contacts (workspace_id, first_name, email) select $1, 'C' || g, 'c' || g || '-' || $2 || '@client.test' from generate_series(1, 201) g",
        [ws, randomUUID()],
      );
      await pool.query(
        `insert into deals (workspace_id, name, contact_id, created_at, updated_at)
         select workspace_id, 'Cleared ' || first_name, id, now() - interval '60 days', now() - interval '5 days'
         from contacts where workspace_id = $1`,
        [ws],
      );
      await pool.query(
        `insert into notes (workspace_id, body, deal_id, created_at)
         select workspace_id, 'old', id, now() - interval '20 days' from deals where workspace_id = $1`,
        [ws],
      );
      await pool.query(
        `insert into capture_items (workspace_id, source_id, sender, status, kind, sender_verdict, thread_verdict, received_at, released_at)
         select workspace_id, 'm-' || id, email, 'released', 'business', 'allow', 'allow', now() - interval '2 days', now()
         from contacts where workspace_id = $1`,
        [ws],
      );
      const risky = await addDeal(ws, "Overdue deal", 1);
      await addNote(ws, risky, 1);
      await addTask(ws, risky, "Call back", new Date(Date.now() - 86400000), false);

      const body = await brief(cookie);
      expect(body.atRisk.map((d) => d.id)).toEqual([risky]);
      expect(body.atRisk[0]?.reasons).toEqual(["overdue_tasks"]);
      expect(body.truncated).toBe(true);
    },
    30_000,
  );

  it("BRF-09 another workspace's deals and tasks never appear", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const deal = await addDeal(b.ws, "B stale deal", 30);
    await addNote(b.ws, deal, 30);
    await addTask(b.ws, deal, "B overdue task", new Date(Date.now() - 86400000), false);

    const own = await brief(b.cookie);
    expect(own.atRisk.map((d) => d.id)).toEqual([deal]);
    expect(own.tasks.map((t) => t.title)).toEqual(["B overdue task"]);

    const other = await brief(a.cookie);
    expect(other.tasks).toEqual([]);
    expect(other.atRisk).toEqual([]);
  });
});
