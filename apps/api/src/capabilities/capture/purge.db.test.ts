import { randomBytes, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import { encryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { listSyncTargets } from "../connections";
import { captureSyncStore, mailboxDataImpact, purgeMailboxData, syncCalendar, syncGmail } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const PUBLIC_URL = "http://localhost:8090";
const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL });
const config = { clientId: "client-123.apps.googleusercontent.com", clientSecret: "shh", publicUrl: PUBLIC_URL };
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
const CAL = "https://www.googleapis.com/auth/calendar.readonly";
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const idToken = (email: string) =>
  ["e30", Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url"), "sig"].join(".");

type Member = { user: string; cookie: string };
type Counts = { events: number; held: number; released: number; cursors: number };

describe.skipIf(!enabled)("disconnect purge (database)", () => {
  let pool: pg.Pool;
  const key = randomBytes(32);
  const workspaces: string[] = [];
  const users: string[] = [];
  const revoked: string[] = [];

  // the connect code is the account email: it picks the id token email and the refresh token "rt-<code>"
  const fetchStub = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const body = new URLSearchParams(String(init?.body ?? ""));
    if (String(input).endsWith("/revoke")) {
      revoked.push(body.get("token") ?? "");
      return new Response("{}", { status: 200 });
    }
    const code = body.get("code") ?? "";
    return json({ access_token: `ya29.${code}`, refresh_token: `rt-${code}`, scope: `openid email ${GMAIL} ${CAL}`, id_token: idToken(code) });
  }) as typeof fetch;

  const app = (purge: typeof purgeMailboxData = purgeMailboxData) =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool, session: sessionConfig },
      connections: {
        pool,
        session: sessionConfig,
        encryptionKey: key,
        google: { config, fetch: fetchStub },
        purgeMailboxData: purge,
        mailboxDataImpact,
      },
    });

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Purge')", [ws]);
    return ws;
  };
  const newMember = async (ws: string): Promise<Member> => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  // owner-side seed as the system so the audit trigger accepts it
  const asOwner = async (sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(sql, params);
      await c.query("commit");
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };
  const connection = (ws: string, user: string, email: string, token = "rt-old") =>
    asOwner(
      `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
       values ($1, $2, 'google', $3, array[$4, $5], $6)`,
      [ws, user, email, GMAIL, CAL, encryptSecret(key, token, `mailbox-refresh-token:${ws}:${user}`)],
    );
  const cursors = (ws: string, email: string) =>
    asOwner(
      `insert into capture_sync_state (workspace_id, account_email, channel, cursor)
       values ($1, $2, 'gmail', 'h1'), ($1, $2, 'calendar', 's1')`,
      [ws, email],
    );
  const event = (ws: string, email: string, id: string, summary = "Standup") =>
    asOwner(
      `insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, starts_at, ends_at)
       values ($1, $2, $3, 'confirmed', $4, '2026-12-01T09:00:00Z', '2026-12-01T10:00:00Z')`,
      [ws, email, id, summary],
    );
  const held = (ws: string, sourceId: string, subject: string | null = "Hello", snippet: string | null = "Hi there") =>
    asOwner("insert into capture_items (workspace_id, source_id, sender, subject, snippet) values ($1, $2, 'ann@x.test', $3, $4)", [
      ws,
      sourceId,
      subject,
      snippet,
    ]);
  const released = (ws: string, sourceId: string) =>
    asOwner(
      `insert into capture_items (workspace_id, source_id, sender, subject, status, kind, released_at)
       values ($1, $2, 'ann@x.test', 'Done', 'released', 'business', now())`,
      [ws, sourceId],
    );
  // a full set for one account: 2 cursors, 2 events, 2 held mails (one with null subject and snippet)
  const fullSet = async (ws: string, email: string) => {
    await cursors(ws, email);
    await event(ws, email, "e1");
    await event(ws, email, "e2");
    await held(ws, `${email}:m1`);
    await held(ws, `${email}:m4`, null, null);
  };

  const n = async (sql: string, params: unknown[], db: pg.Pool | pg.PoolClient = pool) =>
    Number((await db.query<{ c: string }>(sql, params)).rows[0]?.c);
  const countsOf = async (ws: string, email: string, db: pg.Pool | pg.PoolClient = pool): Promise<Counts> => {
    return {
      events: await n("select count(*)::int as c from capture_calendar_events where workspace_id = $1 and account_email = $2", [ws, email], db),
      held: await n(
        "select count(*)::int as c from capture_items where workspace_id = $1 and status = 'held' and starts_with(source_id, $2 || ':')",
        [ws, email],
        db,
      ),
      released: await n(
        "select count(*)::int as c from capture_items where workspace_id = $1 and status = 'released' and starts_with(source_id, $2 || ':')",
        [ws, email],
        db,
      ),
      cursors: await n("select count(*)::int as c from capture_sync_state where workspace_id = $1 and account_email = $2", [ws, email], db),
    };
  };
  const gone: Counts = { events: 0, held: 0, released: 0, cursors: 0 };
  const connectionOf = async (ws: string, user: string) =>
    (await pool.query<{ account_email: string }>("select account_email from mailbox_connections where workspace_id = $1 and user_id = $2", [ws, user]))
      .rows[0]?.account_email;

  const del = (a: ReturnType<typeof app>, who: Member, query = "?confirm=true") =>
    a.request(`/connections/google${query}`, { method: "DELETE", headers: { cookie: who.cookie } });
  const connect = async (a: ReturnType<typeof app>, who: Member, code: string) => {
    const s = await a.request("/connections/google/start", { headers: { cookie: who.cookie } });
    const state = new URL(s.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const mine = s.headers.getSetCookie().find((c) => c.startsWith("mycrm_connect="))?.split(";")[0] ?? "";
    return a.request(`/connections/google/callback?${new URLSearchParams({ code, state })}`, { headers: { cookie: `${who.cookie}; ${mine}` } });
  };

  // runs statements as mycrm_app in a transaction that is always rolled back (`reset role` inside lets a test read as the owner)
  const asApp = async (ws: string | null, run: (c: pg.PoolClient) => Promise<void>) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await run(c);
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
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

  it("CAP-40 another workspace, no workspace and released mail cannot be deleted", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    for (const ws of [a, b]) {
      await cursors(ws, "x@x.com");
      await event(ws, "x@x.com", "e1");
      await held(ws, "x@x.com:held");
      await released(ws, "x@x.com:rel");
    }
    const tables = ["capture_sync_state", "capture_calendar_events", "capture_items"];

    await asApp(a, async (c) => {
      const deleted = [];
      for (const t of tables) deleted.push((await c.query(`delete from ${t}`)).rowCount);
      // a: 2 cursors, 1 event, 1 held (the released item stays)
      expect(deleted).toEqual([2, 1, 1]);
      await c.query("reset role");
      expect(await countsOf(a, "x@x.com", c)).toEqual({ events: 0, held: 0, released: 1, cursors: 0 });
      expect(await countsOf(b, "x@x.com", c)).toEqual({ events: 1, held: 1, released: 1, cursors: 2 });
    });

    await asApp(null, async (c) => {
      for (const t of tables) expect((await c.query(`delete from ${t}`)).rowCount).toBe(0);
    });
    expect(await countsOf(a, "x@x.com")).toEqual({ events: 1, held: 1, released: 1, cursors: 2 });
  });

  it("CAP-41 disconnect deletes only that account's cursors, events and held mail", async () => {
    const ws = await newWorkspace();
    const other = await newWorkspace();
    const u = await newMember(ws);
    await connection(ws, u.user, "a_x@x.com");
    await fullSet(ws, "a_x@x.com");
    await released(ws, "a_x@x.com:m3");
    await held(ws, "abx@x.com:m2");
    await fullSet(ws, "b@x.com");
    await fullSet(other, "a_x@x.com");
    revoked.length = 0;

    const res = await del(app(), u);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: true, purged: { calendarEvents: 2, heldMail: 2, syncCursors: 2 } });
    expect(revoked).toEqual(["rt-old"]);
    expect(await connectionOf(ws, u.user)).toBeUndefined();
    expect(await countsOf(ws, "a_x@x.com")).toEqual({ events: 0, held: 0, released: 1, cursors: 0 });
    expect(await n("select count(*)::int as c from capture_items where workspace_id = $1 and source_id = 'abx@x.com:m2'", [ws])).toBe(1);
    expect(await countsOf(ws, "b@x.com")).toEqual({ events: 2, held: 2, released: 0, cursors: 2 });
    expect(await countsOf(other, "a_x@x.com")).toEqual({ events: 2, held: 2, released: 0, cursors: 2 });
  });

  it("CAP-42 a failing purge keeps the connection and the data", async () => {
    const ws = await newWorkspace();
    const u = await newMember(ws);
    await connection(ws, u.user, "a@x.com");
    await fullSet(ws, "a@x.com");
    const before = await countsOf(ws, "a@x.com");
    const failing = app(async () => {
      throw new Error("purge broke");
    });
    revoked.length = 0;

    const res = await del(failing, u);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(revoked).toHaveLength(0);

    const cb = await connect(failing, u, "b@x.com");
    expect(cb.headers.get("location")).toBe(`${PUBLIC_URL}/settings/connections?error=unavailable`);
    expect(revoked).toEqual(["rt-b@x.com"]);
    expect(await connectionOf(ws, u.user)).toBe("a@x.com");
    expect(await countsOf(ws, "a@x.com")).toEqual(before);
  });

  it("CAP-43 disconnect keeps shared mailbox data while another member is connected", async () => {
    const ws = await newWorkspace();
    const u1 = await newMember(ws);
    const u2 = await newMember(ws);
    await connection(ws, u1.user, "shared@x.com");
    await connection(ws, u2.user, "shared@x.com");
    await fullSet(ws, "shared@x.com");

    const impact = await app().request("/connections/google/impact", { headers: { cookie: u1.cookie } });
    expect(await impact.json()).toEqual({ accountEmail: "shared@x.com", calendarEvents: 0, heldMail: 0, syncCursors: 0, shared: true });

    const res = await del(app(), u1);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { purged: unknown }).purged).toEqual({ calendarEvents: 0, heldMail: 0, syncCursors: 0 });
    expect(await connectionOf(ws, u1.user)).toBeUndefined();
    expect(await connectionOf(ws, u2.user)).toBe("shared@x.com");
    expect(await countsOf(ws, "shared@x.com")).toEqual({ events: 2, held: 2, released: 0, cursors: 2 });
  });

  it("CAP-43 two members disconnecting the same mailbox at once leave nothing behind", async () => {
    const ws = await newWorkspace();
    const u1 = await newMember(ws);
    const u2 = await newMember(ws);
    await connection(ws, u1.user, "shared@x.com");
    await connection(ws, u2.user, "shared@x.com");
    await fullSet(ws, "shared@x.com");
    const a = app();

    const [r1, r2] = await Promise.all([del(a, u1), del(a, u2)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const total = [await r1.json(), await r2.json()].map((b) => {
      const p = (b as { purged: { calendarEvents: number; heldMail: number; syncCursors: number } }).purged;
      return p.calendarEvents + p.heldMail + p.syncCursors;
    });
    // one purge of 2 events + 2 held mails + 2 cursors, the other nothing
    expect(total.sort()).toEqual([0, 6]);
    expect(await connectionOf(ws, u1.user)).toBeUndefined();
    expect(await connectionOf(ws, u2.user)).toBeUndefined();
    expect(await countsOf(ws, "shared@x.com")).toEqual(gone);
  });

  it("CAP-44 impact names the counts and an unconfirmed delete changes nothing", async () => {
    const ws = await newWorkspace();
    const u = await newMember(ws);
    await connection(ws, u.user, "a@x.com");
    await cursors(ws, "a@x.com");
    for (const id of ["e1", "e2", "e3"]) await event(ws, "a@x.com", id);
    await held(ws, "a@x.com:m1");
    await held(ws, "a@x.com:m2");
    const a = app();

    const impact = await a.request("/connections/google/impact", { headers: { cookie: u.cookie } });
    expect(impact.status).toBe(200);
    expect(await impact.json()).toEqual({ accountEmail: "a@x.com", calendarEvents: 3, heldMail: 2, syncCursors: 2, shared: false });

    for (const query of ["", "?confirm=yes"]) {
      const res = await del(a, u, query);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "confirmation_required" });
    }
    expect(await connectionOf(ws, u.user)).toBe("a@x.com");
    expect(await countsOf(ws, "a@x.com")).toEqual({ events: 3, held: 2, released: 0, cursors: 2 });
  });

  it("CAP-45 two concurrent disconnects: one purges, the other answers 404", async () => {
    const ws = await newWorkspace();
    const u = await newMember(ws);
    await connection(ws, u.user, "a@x.com");
    await fullSet(ws, "a@x.com");
    const a = app();

    const [r1, r2, anon] = await Promise.all([del(a, u), del(a, u), a.request("/connections/google?confirm=true", { method: "DELETE" })]);
    expect([r1.status, r2.status].sort()).toEqual([200, 404]);
    expect(anon.status).toBe(401);
    const ok = r1.status === 200 ? r1 : r2;
    const missing = r1.status === 200 ? r2 : r1;
    expect(((await ok.json()) as { purged: unknown }).purged).toEqual({ calendarEvents: 2, heldMail: 2, syncCursors: 2 });
    expect(await missing.json()).toEqual({ error: "not_connected" });
    expect(await countsOf(ws, "a@x.com")).toEqual(gone);
  });

  it("CAP-46 purged rows appear in the audit log without personal text", async () => {
    const ws = await newWorkspace();
    const u = await newMember(ws);
    await connection(ws, u.user, "a@x.com");
    await cursors(ws, "a@x.com");
    await event(ws, "a@x.com", "e1", "Salary review");
    await held(ws, "a@x.com:m1", "Offer letter", "Please sign");
    const mark = Number((await pool.query<{ m: string }>("select coalesce(max(id), 0) as m from audit_events")).rows[0]?.m);

    expect((await del(app(), u)).status).toBe(200);

    const rows = (
      await pool.query<{ table_name: string; actor_kind: string; actor_id: string | null }>(
        "select table_name, actor_kind, actor_id from audit_events where workspace_id = $1 and id > $2 and operation = 'delete'",
        [ws, mark],
      )
    ).rows;
    for (const table of ["mailbox_connections", "capture_calendar_events", "capture_items", "capture_sync_state"]) {
      expect(rows.some((r) => r.table_name === table)).toBe(true);
    }
    expect(rows.every((r) => r.actor_kind === "person" && r.actor_id === u.user)).toBe(true);
    const text = (await pool.query<{ t: string }>("select audit_events::text as t from audit_events where workspace_id = $1", [ws])).rows
      .map((r) => r.t)
      .join("\n");
    expect(text).not.toContain("Salary review");
    expect(text).not.toContain("Offer letter");
  });

  it("CAP-48 disconnect with nothing synced", async () => {
    const ws = await newWorkspace();
    const u = await newMember(ws);
    await connection(ws, u.user, "a@x.com");

    const res = await del(app(), u);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { purged: unknown }).purged).toEqual({ calendarEvents: 0, heldMail: 0, syncCursors: 0 });
    expect(await connectionOf(ws, u.user)).toBeUndefined();
  });

  it("CAP-49 a different account purges the old data, the same account keeps it", async () => {
    const ws = await newWorkspace();
    const u = await newMember(ws);
    const v = await newMember(ws);
    await connection(ws, u.user, "a@x.com");
    await connection(ws, v.user, "v@x.com");
    await fullSet(ws, "a@x.com");
    await fullSet(ws, "v@x.com");
    const a = app();

    expect((await connect(a, u, "b@x.com")).headers.get("location")).toBe(`${PUBLIC_URL}/settings/connections?connected=google`);
    expect((await connect(a, v, "v@x.com")).headers.get("location")).toBe(`${PUBLIC_URL}/settings/connections?connected=google`);

    expect(await connectionOf(ws, u.user)).toBe("b@x.com");
    expect(await countsOf(ws, "a@x.com")).toEqual(gone);
    expect(await connectionOf(ws, v.user)).toBe("v@x.com");
    expect(await countsOf(ws, "v@x.com")).toEqual({ events: 2, held: 2, released: 0, cursors: 2 });
  });

  it("CAP-41 a sync that read its targets before the disconnect writes nothing back", async () => {
    const ws = await newWorkspace();
    const u = await newMember(ws);
    const email = `race-${randomUUID()}@x.com`;
    await connection(ws, u.user, email);
    await fullSet(ws, email);
    expect(await listSyncTargets(pool)).toContainEqual({ workspaceId: ws, userId: u.user, accountEmail: email });

    // the first provider call lets the disconnect commit, then the sync goes on to write what it fetched
    let disconnect: Promise<Response> | undefined;
    const routes: string[] = [];
    const google = (async (input: Parameters<typeof fetch>[0]) => {
      disconnect ??= Promise.resolve(del(app(), u));
      expect((await disconnect).status).toBe(200);
      const path = new URL(String(input)).pathname;
      if (path.includes("/calendar/")) {
        routes.push("calendar");
        return json({ items: [{ id: "e9", status: "confirmed", summary: "Late", start: { dateTime: "2026-12-10T09:00:00Z" }, end: { dateTime: "2026-12-10T10:00:00Z" } }], nextSyncToken: "s2" });
      }
      if (path.endsWith("/history")) {
        routes.push("history");
        return json({ history: [{ messagesAdded: [{ message: { id: "m9" } }] }], historyId: "h2" });
      }
      if (path.endsWith("/profile")) {
        routes.push("profile");
        return json({ emailAddress: email, historyId: "h3" });
      }
      routes.push("get");
      return json({ id: "m9", snippet: "late mail", payload: { headers: [{ name: "From", value: "ann@x.test" }, { name: "Subject", value: "Late" }] } });
    }) as typeof fetch;
    const target = { workspaceId: ws, accountEmail: email };

    await Promise.all([
      syncGmail({ store: captureSyncStore(pool), fetch: google }, target, "at-1"),
      syncCalendar({ store: captureSyncStore(pool), fetch: google }, target, "at-1"),
    ]);

    expect(routes).toContain("calendar");
    expect(routes.some((r) => r === "history" || r === "profile")).toBe(true);
    expect(await connectionOf(ws, u.user)).toBeUndefined();
    expect(await countsOf(ws, email)).toEqual(gone);
  });

  it("CAP-43 the in-use check answers only about the current workspace", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const u = await newMember(b);
    await connection(b, u.user, "inuse@x.com");
    const inUse = async (c: pg.PoolClient, ws: string) =>
      (await c.query<{ v: boolean }>("select public.mailbox_email_in_use($1, $2) as v", [ws, "inuse@x.com"])).rows[0]?.v;

    await asApp(a, async (c) => expect(await inUse(c, b)).toBe(false));
    await asApp(null, async (c) => expect(await inUse(c, b)).toBe(false));
    await asApp(b, async (c) => expect(await inUse(c, b)).toBe(true));
  });
});
