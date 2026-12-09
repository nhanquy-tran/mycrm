import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import { Hono } from "hono";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { TimelineEntryView } from "@mycrm/shared";
import { createApp, type AppEnv } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { mountTimeline, type TimelineCursor, type TimelineSources } from "./timeline";

const WS = randomUUID();
const CONTACT = randomUUID();
const COMPANY = randomUUID();

const sourceId = (e: TimelineEntryView): string => e.id.slice(e.kind.length + 1);

// descending key (at, kind, id): at and kind as strings, a change id numerically, other ids as text
function compare(a: { at: string; kind: string; id: string }, b: { at: string; kind: string; id: string }): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  if (a.kind === "change") return Number(a.id) - Number(b.id);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const keyOf = (e: TimelineEntryView) => ({ at: e.at, kind: e.kind, id: sourceId(e) });

function page(all: TimelineEntryView[], before: TimelineCursor | null, limit: number): TimelineEntryView[] {
  return all
    .filter((e) => (before ? compare(keyOf(e), before) < 0 : true))
    .sort((a, b) => compare(keyOf(b), keyOf(a)))
    .slice(0, limit);
}

type Calls = { loadRecord: number; mail: number; notes: number; changes: number };

function stubSources(data: {
  mail?: TimelineEntryView[];
  notes?: TimelineEntryView[];
  changes?: TimelineEntryView[];
  emails?: string[];
  mailError?: Error;
}): { sources: TimelineSources; calls: Calls } {
  const calls: Calls = { loadRecord: 0, mail: 0, notes: 0, changes: 0 };
  const sources: TimelineSources = {
    async loadRecord() {
      calls.loadRecord += 1;
      return { emails: data.emails ?? ["ann@acme.test"] };
    },
    async mail(_ws, _addresses, before, limit) {
      calls.mail += 1;
      if (data.mailError) throw data.mailError;
      return page(data.mail ?? [], before, limit);
    },
    async meetings() {
      return [];
    },
    async notes(_ws, _kind, _id, before, limit) {
      calls.notes += 1;
      return page(data.notes ?? [], before, limit);
    },
    async changes(_ws, _kind, _id, before, limit) {
      calls.changes += 1;
      return page(data.changes ?? [], before, limit);
    },
  };
  return { sources, calls };
}

function appWith(sources: TimelineSources): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("session", { sessionId: randomUUID(), userId: randomUUID(), workspaceId: WS, role: "member" });
    await next();
  });
  mountTimeline(app, sources);
  return app;
}

const T = (s: number) => `2026-01-01T10:00:0${s}.000000`;
const mail = (id: string, at: string): TimelineEntryView => ({
  kind: "mail",
  id: `mail:${id}`,
  at,
  sender: "ann@acme.test",
  subject: "Hello",
  snippet: "Hi there",
});
const note = (id: string, at: string): TimelineEntryView => ({ kind: "note", id: `note:${id}`, at, body: `body ${id}` });
const change = (id: string, at: string): TimelineEntryView => ({
  kind: "change",
  id: `change:${id}`,
  at,
  operation: "update",
  changedColumns: ["title"],
  actorKind: "person",
  actorId: null,
});

describe("record timeline routes (stubbed sources)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("REC-64 paging with equal times repeats and skips nothing", async () => {
    const { sources } = stubSources({
      mail: [mail("m1", T(5)), mail("m3", T(3))],
      notes: [note("n2", T(4)), note("n1", T(3))],
      changes: [change("12", T(3)), change("10", T(2)), change("9", T(2))],
    });
    const app = appWith(sources);
    const expected = ["mail:m1", "note:n2", "note:n1", "mail:m3", "change:12", "change:10", "change:9"];
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/records/contacts/${CONTACT}/timeline?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const res = await app.request(url);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { entries: TimelineEntryView[]; next: string | null };
      expect(body.entries.length).toBeLessThanOrEqual(3);
      seen.push(...body.entries.map((e) => e.id));
      cursor = body.next;
      pages += 1;
    } while (cursor && pages < 10);
    expect(seen).toEqual(expected);
    expect(pages).toBe(3);
  });

  it("REC-64 bad cursor and limit answer 400 without a query", async () => {
    const { sources, calls } = stubSources({ mail: [mail("m1", T(1))] });
    const app = appWith(sources);
    for (const query of ["cursor=not-a-cursor", "limit=0", "limit=101", "limit=abc"]) {
      const res = await app.request(`/records/contacts/${CONTACT}/timeline?${query}`);
      expect(res.status, query).toBe(400);
    }
    expect(calls).toEqual({ loadRecord: 0, mail: 0, notes: 0, changes: 0 });
  });

  it("REC-67 one failing source answers 503 with no entries", async () => {
    const logs = [
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "log").mockImplementation(() => undefined),
    ];
    const { sources } = stubSources({
      notes: [note("n1", T(1))],
      changes: [change("1", T(2))],
      mailError: new Error("read failed for Quarterly pricing secret / Please keep this snippet private"),
    });
    const res = await appWith(sources).request(`/records/contacts/${CONTACT}/timeline`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ error: "unavailable" });
    expect(body).not.toHaveProperty("entries");
    const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls.map((args) => args.map(String))));
    expect(logged).not.toContain("Quarterly pricing secret");
    expect(logged).not.toContain("keep this snippet private");
  });

  it("REC-67 a company with more than 500 contact emails answers 503", async () => {
    const emails = Array.from({ length: 501 }, (_, i) => `person${i}@acme.test`);
    const { sources, calls } = stubSources({ emails, mail: [mail("m1", T(1))], notes: [note("n1", T(2))] });
    const res = await appWith(sources).request(`/records/companies/${COMPANY}/timeline`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ error: "unavailable" });
    expect(body).not.toHaveProperty("entries");
    expect(calls.mail).toBe(0);
    expect(calls.notes).toBe(0);
    expect(calls.changes).toBe(0);
  });
});

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!enabled)("record timeline routes (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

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

  it("REC-66 a viewer reads and no session is refused", async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Timeline roles')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'viewer')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    const cookie = made.cookie.split(";")[0] ?? "";
    const contact = String(
      (await pool.query("insert into contacts (workspace_id, first_name) values ($1, 'Ann') returning id", [ws])).rows[0].id,
    );
    const app = createApp({ dbReady: async () => true, workspaces: { pool, session } });

    const viewer = await app.request(`/records/contacts/${contact}/timeline`, { headers: { cookie } });
    expect(viewer.status).toBe(200);
    const anonymous = await app.request(`/records/contacts/${contact}/timeline`);
    expect(anonymous.status).toBe(401);
  }, 30_000);
});
