import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TimelineEntryView } from "@mycrm/shared";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Meeting = Extract<TimelineEntryView, { kind: "meeting" }>;
type Kind = "contacts" | "companies" | "deals";

describe.skipIf(!enabled)("record timeline summaries (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const addUser = async (ws: string, role: "member" | "viewer") => {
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
    await pool.query("insert into workspaces (id, name) values ($1, 'Timeline summaries')", [ws]);
    return { ws, member: await addUser(ws, "member"), viewer: await addUser(ws, "viewer") };
  };

  const app = () => createApp({ dbReady: async () => true, workspaces: { pool, session } });
  const meetingsOf = async (cookie: string, kind: Kind, id: string): Promise<Meeting[]> => {
    const res = await app().request(`/records/${kind}/${id}/timeline?limit=100`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entries: TimelineEntryView[] };
    return body.entries.filter((e): e is Meeting => e.kind === "meeting");
  };

  const seedContact = async (ws: string, email: string, companyId: string | null = null) =>
    String(
      (await pool.query("insert into contacts (workspace_id, first_name, email, company_id) values ($1, 'Ann', $2, $3) returning id", [ws, email, companyId])).rows[0].id,
    );

  const seedEvent = async (ws: string, attendees: string[], title: string, startsAt: string): Promise<string> => {
    const id = randomUUID();
    await pool.query(
      `insert into capture_calendar_events (id, workspace_id, account_email, source_id, status, summary, all_day, starts_at, ends_at, attendees)
       values ($1, $2, 'me@x.test', $3, 'confirmed', $4, false, $5, $5::timestamptz + interval '1 hour', $6)`,
      [id, ws, randomUUID(), title, startsAt, attendees],
    );
    return id;
  };

  const seedSummary = async (ws: string, eventId: string, points: { text: string; cites: number[] }[]): Promise<string> => {
    const id = randomUUID();
    await pool.query("insert into transcripts (id, workspace_id, title, format, skipped_count, calendar_event_id) values ($1, $2, 'T', 'vtt', 0, $3)", [id, ws, eventId]);
    await pool.query("insert into transcript_summaries (workspace_id, transcript_id, status, attempts, points, model) values ($1, $2, 'done', 0, $3::jsonb, 'fake-mid')", [
      ws,
      id,
      JSON.stringify(points),
    ]);
    return id;
  };

  const five = (prefix: string) => [1, 2, 3, 4, 5].map((i) => ({ text: `${prefix} point ${i}`, cites: [i * 10, i * 10 + 5] }));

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

  it("MTG-58 contact, company and deal timelines show one summarised entry", async () => {
    const { ws, member } = await newWorkspace();
    const company = String((await pool.query("insert into companies (workspace_id, name) values ($1, 'Acme') returning id", [ws])).rows[0].id);
    const contact = await seedContact(ws, "ann@acme.test", company);
    const deal = String((await pool.query("insert into deals (workspace_id, name, contact_id) values ($1, 'Deal', $2) returning id", [ws, contact])).rows[0].id);
    const withSummary = await seedEvent(ws, ["ann@acme.test"], "Summarised", "2026-12-10T09:00:00Z");
    const plain = await seedEvent(ws, ["ann@acme.test"], "Plain", "2026-12-09T09:00:00Z");
    const transcript = await seedSummary(ws, withSummary, five("Ann"));

    for (const [kind, id] of [["contacts", contact], ["companies", company], ["deals", deal]] as const) {
      const meetings = await meetingsOf(member.cookie, kind, id);
      expect(meetings.map((m) => m.id)).toEqual([`meeting:${withSummary}`, `meeting:${plain}`]);
      expect(meetings[0]).toMatchObject({ transcriptId: transcript, pointCount: 5, points: five("Ann").slice(0, 3) });
      expect(meetings[0]?.points).toHaveLength(3);
      expect(meetings[1]).not.toHaveProperty("transcriptId");
      expect(meetings[1]).not.toHaveProperty("pointCount");
      expect(meetings[1]).not.toHaveProperty("points");
    }
  }, 30_000);

  it("MTG-58 a record that matches no attendee gets no entry", async () => {
    const { ws, member } = await newWorkspace();
    const ann = await seedContact(ws, "ann@acme.test");
    const event = await seedEvent(ws, ["bob@acme.test"], "Bob only", "2026-12-10T09:00:00Z");
    await seedSummary(ws, event, five("Bob"));
    expect(await meetingsOf(member.cookie, "contacts", ann)).toEqual([]);
  }, 30_000);

  it("MTG-61 a viewer sees the summary and workspace B's summary stays hidden", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const contactA = await seedContact(a.ws, "ann@acme.test");
    await seedContact(b.ws, "ann@acme.test");
    const eventA = await seedEvent(a.ws, ["ann@acme.test"], "A meeting", "2026-12-10T09:00:00Z");
    const eventB = await seedEvent(b.ws, ["ann@acme.test"], "B meeting", "2026-12-10T09:00:00Z");
    await seedSummary(a.ws, eventA, five("Alpha"));
    await seedSummary(b.ws, eventB, five("Bravo"));

    const res = await app().request(`/records/contacts/${contactA}/timeline?limit=100`, { headers: { cookie: a.viewer.cookie } });
    expect(res.status).toBe(200);
    const text = await res.text();
    const meetings = (JSON.parse(text) as { entries: TimelineEntryView[] }).entries.filter((e): e is Meeting => e.kind === "meeting");
    expect(meetings).toHaveLength(1);
    expect(meetings[0]).toMatchObject({ id: `meeting:${eventA}`, pointCount: 5, points: five("Alpha").slice(0, 3) });
    expect(text).not.toContain("Bravo");
    expect(text).not.toContain(eventB);

    const anonymous = await app().request(`/records/contacts/${contactA}/timeline`);
    expect(anonymous.status).toBe(401);
  }, 30_000);
});
