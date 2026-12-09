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

describe.skipIf(!enabled)("record timeline meetings (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Timeline meetings')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { ws, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const meetingsOf = async (cookie: string, kind: "contacts" | "companies" | "deals", id: string): Promise<Meeting[]> => {
    const app = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    const res = await app.request(`/records/${kind}/${id}/timeline?limit=100`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { entries: TimelineEntryView[] };
    return body.entries.filter((e): e is Meeting => e.kind === "meeting");
  };

  const seedContact = async (ws: string, email: string, companyId: string | null = null) =>
    String(
      (
        await pool.query("insert into contacts (workspace_id, first_name, email, company_id) values ($1, 'Ann', $2, $3) returning id", [
          ws,
          email,
          companyId,
        ])
      ).rows[0].id,
    );

  const seedEvent = (
    ws: string,
    attendees: string[],
    opts: { status?: "confirmed" | "cancelled"; summary?: string | null; startsAt?: string; allDay?: boolean } = {},
  ) => {
    const cancelled = opts.status === "cancelled";
    const start = opts.startsAt ?? "2026-12-10T09:00:00Z";
    return pool.query(
      `insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, all_day, starts_at, ends_at, attendees)
       values ($1, 'me@x.test', $2, $3, $4, $5, $6, $7, $8)`,
      [
        ws,
        randomUUID(),
        opts.status ?? "confirmed",
        opts.summary === undefined ? "Sync" : opts.summary,
        opts.allDay ?? false,
        cancelled ? null : start,
        cancelled ? null : new Date(new Date(start).getTime() + 3_600_000).toISOString(),
        attendees,
      ],
    );
  };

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

  it("REC-71 a contact timeline shows meetings with that attendee", async () => {
    const { ws, cookie } = await newWorkspace();
    const contact = await seedContact(ws, "Ann@Acme.test");
    await seedEvent(ws, ["ann@acme.test"], { summary: "With Ann" });
    await seedEvent(ws, ["bob@acme.test"], { summary: "With Bob" });
    await seedEvent(ws, ["ann@acme.test"], { status: "cancelled", summary: null });
    const meetings = await meetingsOf(cookie, "contacts", contact);
    expect(meetings.map((m) => m.summary)).toEqual(["With Ann"]);
  }, 30_000);

  it("REC-71 a deal timeline shows its contact's meetings", async () => {
    const { ws, cookie } = await newWorkspace();
    const contact = await seedContact(ws, "ann@acme.test");
    const deal = String(
      (await pool.query("insert into deals (workspace_id, name, contact_id) values ($1, 'Deal', $2) returning id", [ws, contact])).rows[0].id,
    );
    await seedEvent(ws, ["ann@acme.test"], { summary: "Deal call" });
    await seedEvent(ws, ["other@acme.test"], { summary: "Unrelated" });
    const meetings = await meetingsOf(cookie, "deals", deal);
    expect(meetings.map((m) => m.summary)).toEqual(["Deal call"]);
  }, 30_000);

  it("REC-72 company meetings match contacts and the exact domain", async () => {
    const { ws, cookie } = await newWorkspace();
    const company = String(
      (await pool.query("insert into companies (workspace_id, name, domain) values ($1, 'Acme', 'Acme.test') returning id", [ws])).rows[0].id,
    );
    await seedContact(ws, "ann@mail.test", company);
    await seedEvent(ws, ["ann@mail.test"], { summary: "by contact" });
    await seedEvent(ws, ["zed@acme.test"], { summary: "by domain" });
    await seedEvent(ws, ["x@sub.acme.test"], { summary: "subdomain" });
    await seedEvent(ws, ["y@notacme.test"], { summary: "longer domain" });
    const meetings = await meetingsOf(cookie, "companies", company);
    expect(meetings.map((m) => m.summary).sort()).toEqual(["by contact", "by domain"]);
  }, 30_000);

  it("REC-73 a meeting without a title and an all-day meeting still appear", async () => {
    const { ws, cookie } = await newWorkspace();
    const contact = await seedContact(ws, "ann@acme.test");
    await seedEvent(ws, ["ann@acme.test"], { summary: null, startsAt: "2026-12-12T09:00:00Z" });
    await seedEvent(ws, ["ann@acme.test"], { summary: "Offsite", startsAt: "2026-12-11T00:00:00Z", allDay: true });
    const meetings = await meetingsOf(cookie, "contacts", contact);
    // newest first: the untitled event (12 Dec 09:00) precedes the all-day one (11 Dec 00:00)
    expect(meetings).toHaveLength(2);
    expect(meetings[0]?.summary).toBeNull();
    expect(meetings[0]?.at).toBe(meetings[0]?.startsAt);
    expect(meetings[1]?.allDay).toBe(true);
    expect(meetings[1]?.startsAt.startsWith("2026-12-11T00:00:00")).toBe(true);
  }, 30_000);
});
