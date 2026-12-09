import { randomUUID } from "node:crypto";
import type { AiRouter } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { listSentStyle } from "../capture";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { followUpRoutes } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Role = "member" | "viewer";

describe.skipIf(!enabled)("follow-up drafts (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];
  const run = vi.fn();
  const propose = vi.fn();
  const ai = { run } as unknown as AiRouter;

  const addUser = async (ws: string, role: Role) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Follow-up tests')", [ws]);
    return ws;
  };

  const connectMailbox = async (ws: string, user: string, address: string) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await client.query("select set_config('app.actor_kind', 'system', true)");
      await client.query(
        `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
         values ($1, $2, 'google', $3, array['gmail.readonly'], 'v1.a.b.c')`,
        [ws, user, address],
      );
      await client.query("commit");
    } catch (err) {
      await client.query("rollback");
      throw err;
    } finally {
      client.release();
    }
  };

  const addDeal = async (ws: string, email: string) => {
    const contact = (
      await pool.query<{ id: string }>("insert into contacts (workspace_id, first_name, email) values ($1, 'Ann', $2) returning id", [ws, email])
    ).rows[0]?.id as string;
    return (
      await pool.query<{ id: string }>("insert into deals (workspace_id, name, contact_id) values ($1, 'Kitchen refit', $2) returning id", [ws, contact])
    ).rows[0]?.id as string;
  };

  const addMail = (ws: string, sender: string, subject: string, snippet: string, days: number, status: "released" | "held") =>
    pool.query(
      `insert into capture_items (workspace_id, source_id, sender, subject, snippet, status, kind, sender_verdict, thread_verdict, received_at, released_at)
       values ($1, $2, $3, $4, $5, $6, 'business', 'allow', 'allow', now() - make_interval(days => $7), $8)`,
      [ws, randomUUID(), sender, subject, snippet, status, days, status === "released" ? new Date() : null],
    );

  // the style samples are read for the session user by the real capture reader
  const app = (ws: string) =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool, session },
      routes: (a) =>
        void a.route(
          "/",
          followUpRoutes({ pool, ai, proposeSendMail: propose as never, sentStyle: (userId) => listSentStyle(pool, ws, userId) }),
        ),
    });

  const post = (ws: string, path: string, cookie: string | null, body: unknown = {}) =>
    app(ws).request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  beforeEach(() => {
    run.mockReset();
    propose.mockReset();
    run.mockResolvedValue({ ok: true, output: { subject: "Following up", body: "Hello Ann" } });
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("BRF-27 role and tenant limits", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const deal = await addDeal(a, `ann-${randomUUID()}@client.test`);
    const memberB = await addUser(b, "member");
    const viewerA = await addUser(a, "viewer");

    const routes = (id: string) => [`/briefs/deals/${id}/followup-draft`, `/briefs/deals/${id}/followup`];
    const body = { subject: "Hi", body: "Hello" };
    for (const [i, path] of routes(deal).entries()) {
      expect((await post(b, path, memberB.cookie, body)).status, `other workspace ${i}`).toBe(404);
      expect((await post(a, path, viewerA.cookie, body)).status, `viewer ${i}`).toBe(403);
      expect((await post(a, path, null, body)).status, `anonymous ${i}`).toBe(401);
    }
    for (const [i, path] of routes("abc").entries()) {
      expect((await post(b, path, memberB.cookie, body)).status, `non-uuid ${i}`).toBe(404);
    }
    for (const path of routes(randomUUID())) {
      expect((await post(b, path, memberB.cookie, body)).status).toBe(404);
    }
    expect(run).not.toHaveBeenCalled();
    expect(propose).not.toHaveBeenCalled();
  });

  it("BRF-29 only own, released, same-workspace mail is sampled", async () => {
    const a = await newWorkspace();
    const other = await newWorkspace();
    const me = await addUser(a, "member");
    const mine = `me-${randomUUID()}@t.test`;
    await connectMailbox(a, me.user, mine);
    const deal = await addDeal(a, `ann-${randomUUID()}@client.test`);

    // days ago 1..6: own-1 is the newest; the 6th is beyond the limit of 5
    for (let i = 1; i <= 6; i++) await addMail(a, `Me <${mine}>`, `own-${i}-${"s".repeat(300)}`, `snip-${i}-${"n".repeat(300)}`, i, "released");
    await addMail(a, mine, "held-subject", "held-snippet", 0, "held");
    await addMail(a, `colleague-${randomUUID()}@t.test`, "colleague-subject", "colleague-snippet", 0, "released");
    await addMail(other, mine, "otherws-subject", "otherws-snippet", 0, "released");

    const res = await post(a, `/briefs/deals/${deal}/followup-draft`, me.cookie);
    expect(res.status).toBe(200);
    expect(run).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(run.mock.calls[0]?.[1]);

    for (const gone of ["held-subject", "held-snippet", "colleague-subject", "colleague-snippet", "otherws-subject", "otherws-snippet", "own-6", "snip-6"]) {
      expect(sent).not.toContain(gone);
    }
    const positions = [1, 2, 3, 4, 5].map((i) => sent.indexOf(`own-${i}-`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((x, y) => x - y)).toEqual(positions); // newest first
    expect(sent).toContain("snip-1-");
    // subject and snippet are each cut to 200 characters (6 marker chars + 194 filler)
    expect(sent).toContain("s".repeat(194));
    expect(sent).not.toContain("s".repeat(195));
    expect(sent).not.toContain("n".repeat(195));
    expect(sent).not.toContain(mine);
  }, 30_000);
});
