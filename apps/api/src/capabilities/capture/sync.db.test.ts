import { randomBytes, randomUUID } from "node:crypto";
import type { AiRouter } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import { encryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listSyncTargets } from "../connections";
import { captureSyncStore, pgCaptureStore, runSyncTick, syncCalendar, syncGmail } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Call = { route: string; url: URL; auth: string; body: URLSearchParams };
type Reply = Response | Record<string, unknown> | undefined;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fail = (status: number) => json({ error: { code: status } }, status);

const routeOf = (u: URL) => {
  const p = u.pathname;
  if (p.endsWith("/token")) return "token";
  if (p.includes("/calendar/")) return "calendar";
  if (p.endsWith("/profile")) return "profile";
  if (p.endsWith("/history")) return "history";
  if (/\/messages\/[^/]+$/.test(p)) return "get";
  if (p.endsWith("/messages")) return "list";
  return "other";
};

// A stand-in for the Google HTTP APIs. Gmail: users/me/profile, history?startHistoryId, messages?q, messages/<id>;
// Calendar: calendars/primary/events?syncToken|timeMin; token endpoint: refresh_token -> access token "at-<refresh token>".
const fakeGoogle = (handler: (c: Call, n: number) => Reply | Promise<Reply>) => {
  const calls: Call[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    const call: Call = {
      route: routeOf(u),
      url: u,
      auth: headers.get("authorization") ?? "",
      body: new URLSearchParams(typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : ""),
    };
    calls.push(call);
    const n = calls.filter((c) => c.route === call.route).length;
    const r = await handler(call, n);
    if (r instanceof Response) return r;
    if (r) return json(r);
    if (call.route === "get") {
      const id = u.pathname.split("/").pop() ?? "";
      return json({
        id,
        snippet: `snip-${id}`,
        payload: { headers: [{ name: "From", value: "ann@x.test" }, { name: "Subject", value: `subj-${id}` }] },
      });
    }
    if (call.route === "token") return json({ access_token: `at-${call.body.get("refresh_token")}`, expires_in: 3600 });
    return json({});
  }) as typeof fetch;
  return { fetch: fetchImpl, calls, of: (route: string) => calls.filter((c) => c.route === route) };
};

const attempt = (p: Promise<unknown>) => p.then(() => undefined, () => undefined);
const rejectingAi = { run: () => Promise.reject(new Error("no model call in the sync")) } as unknown as AiRouter;

describe.skipIf(!enabled)("continuous sync (database)", () => {
  let pool: pg.Pool;
  let sweepLock: pg.PoolClient | undefined;
  const key = randomBytes(32);
  const workspaces: string[] = [];
  const users: string[] = [];

  const store = () => captureSyncStore(pool);
  const queue = () => pgCaptureStore(pool, rejectingAi);
  const gmailDeps = (fetchImpl: typeof fetch) => ({ store: store(), queue: queue(), fetch: fetchImpl });

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Sync')", [ws]);
    return ws;
  };
  const email = () => `acct-${randomUUID()}@x.test`;

  const connect = async (ws: string, address: string, refreshToken: string, decryptable = true) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const aad = `mailbox-refresh-token:${ws}:${decryptable ? user : randomUUID()}`;
    await pool.query(
      `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
       values ($1, $2, 'google', $3, $4, $5)`,
      [ws, user, address, ["gmail.readonly", "calendar.readonly"], encryptSecret(key, refreshToken, aad)],
    );
    return user;
  };

  const seedCursor = (ws: string, address: string, channel: "gmail" | "calendar", cursor: string, updatedAt = new Date()) =>
    pool.query(
      "insert into capture_sync_state (workspace_id, account_email, channel, cursor, updated_at) values ($1, $2, $3, $4, $5)",
      [ws, address, channel, cursor, updatedAt],
    );
  const cursorOf = async (ws: string, address: string, channel: "gmail" | "calendar") =>
    (
      await pool.query<{ cursor: string }>(
        "select cursor from capture_sync_state where workspace_id = $1 and account_email = $2 and channel = $3",
        [ws, address, channel],
      )
    ).rows[0]?.cursor;
  const items = async (ws: string) =>
    (await pool.query("select source_id, sender, subject, snippet, workspace_id from capture_items where workspace_id = $1 order by source_id", [ws]))
      .rows as Record<string, string>[];
  const events = async (ws: string, address: string) =>
    (
      await pool.query(
        `select source_id, status, summary, all_day, starts_at, ends_at from capture_calendar_events
         where workspace_id = $1 and account_email = $2 order by source_id`,
        [ws, address],
      )
    ).rows as { source_id: string; status: string; summary: string | null; all_day: boolean; starts_at: Date | null; ends_at: Date | null }[];
  const seedEvent = (ws: string, address: string, sourceId: string, summary: string) =>
    pool.query(
      `insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, starts_at, ends_at)
       values ($1, $2, $3, 'confirmed', $4, '2026-12-01T09:00:00Z', '2026-12-01T10:00:00Z')`,
      [ws, address, sourceId, summary],
    );

  const asApp = async (ws: string | null, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      return { rows: r.rows as Record<string, unknown>[], rowCount: r.rowCount ?? 0, code: undefined as string | undefined };
    } catch (e) {
      return { rows: [], rowCount: 0, code: (e as { code?: string }).code };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  const eventItem = (id: string, summary: string, start = "2026-12-10T09:00:00Z", end = "2026-12-10T10:00:00Z") => ({
    id,
    status: "confirmed",
    summary,
    start: { dateTime: start },
    end: { dateTime: end },
  });

  // runSyncTick sweeps every active connection in the shared CI database and marks one it cannot decrypt (another
  // file's key) as 'error'; this file and onboarding/backfill.db.test.ts hold one lock so a sweep never runs during the other file.
  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    sweepLock = await pool.connect();
    await sweepLock.query("select pg_advisory_lock(hashtext('mycrm-test:connection-sweep'))");
  }, 120_000);

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    if (sweepLock) {
      await sweepLock.query("select pg_advisory_unlock(hashtext('mycrm-test:connection-sweep'))");
      sweepLock.release();
    }
    await pool.end();
  });

  it("CAP-20 another workspace and no workspace see no sync state or calendar events", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const ea = email();
    const eb = email();
    await seedCursor(a, ea, "gmail", "1");
    await seedCursor(b, eb, "gmail", "2");
    await seedEvent(a, ea, "ev", "A event");
    await seedEvent(b, eb, "ev", "B event");

    for (const table of ["capture_sync_state", "capture_calendar_events"]) {
      const seen = await asApp(a, `select workspace_id from ${table} where workspace_id = any($1)`, [[a, b]]);
      expect(seen.rows.map((r) => r.workspace_id)).toEqual([a]);
      const none = await asApp(null, `select 1 from ${table}`);
      expect(none.rows).toHaveLength(0);
    }

    const updState = await asApp(a, "update capture_sync_state set cursor = 'x' where workspace_id = $1", [b]);
    const updEvent = await asApp(a, "update capture_calendar_events set summary = 'x' where workspace_id = $1", [b]);
    expect(updState.rowCount).toBe(0);
    expect(updEvent.rowCount).toBe(0);
    expect(await cursorOf(b, eb, "gmail")).toBe("2");
    expect((await events(b, eb))[0]?.summary).toBe("B event");

    const insState = await asApp(a, "insert into capture_sync_state (workspace_id, account_email, channel, cursor) values ($1, 'z@x.test', 'gmail', '1')", [b]);
    const insEvent = await asApp(
      a,
      "insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, starts_at, ends_at) values ($1, 'z@x.test', 'z', 'confirmed', 's', now(), now())",
      [b],
    );
    expect(insState.code).toBe("42501");
    expect(insEvent.code).toBe("42501");
  });

  it("CAP-22 a first sync with no cursor stores the current history id and enqueues nothing", async () => {
    const ws = await newWorkspace();
    const address = email();
    await connect(ws, address, "rt-sync");
    const g = fakeGoogle((c) => (c.route === "profile" ? { emailAddress: address, historyId: "12345678901234567890" } : undefined));

    await syncGmail(gmailDeps(g.fetch), { workspaceId: ws, accountEmail: address }, "at-1");

    expect(g.of("history")).toHaveLength(0);
    expect(g.of("list")).toHaveLength(0);
    expect(await items(ws)).toHaveLength(0);
    expect(await cursorOf(ws, address, "gmail")).toBe("12345678901234567890");
  });

  it("CAP-23 a sync with a cursor enqueues only the changes after it", async () => {
    const ws = await newWorkspace();
    const address = email();
    await connect(ws, address, "rt-sync");
    await seedCursor(ws, address, "gmail", "1001");
    const g = fakeGoogle((c) =>
      c.route === "history" ? { history: [{ messagesAdded: [{ message: { id: "m3" } }] }], historyId: "1005" } : undefined,
    );

    await syncGmail(gmailDeps(g.fetch), { workspaceId: ws, accountEmail: address }, "at-1");

    expect(g.of("history").map((c) => c.url.searchParams.get("startHistoryId"))).toEqual(["1001"]);
    expect(g.of("history")[0]?.auth).toBe("Bearer at-1");
    expect(await items(ws)).toEqual([
      { source_id: `${address}:m3`, sender: "ann@x.test", subject: "subj-m3", snippet: "snip-m3", workspace_id: ws },
    ]);
    expect(await cursorOf(ws, address, "gmail")).toBe("1005");
  });

  it("CAP-24 a failed fetch keeps the cursor and the next run resumes without duplicates", async () => {
    const ws = await newWorkspace();
    const address = email();
    await connect(ws, address, "rt-sync");
    await seedCursor(ws, address, "gmail", "1001");
    const g = fakeGoogle((c, n) => {
      if (c.route !== "history") return undefined;
      return n === 1 ? fail(500) : { history: [{ messagesAdded: [{ message: { id: "m3" } }] }], historyId: "1005" };
    });
    const target = { workspaceId: ws, accountEmail: address };

    await attempt(syncGmail(gmailDeps(g.fetch), target, "at-1"));
    expect(await cursorOf(ws, address, "gmail")).toBe("1001");
    expect(await items(ws)).toHaveLength(0);

    await attempt(syncGmail(gmailDeps(g.fetch), target, "at-1"));
    expect((await items(ws)).map((r) => r.source_id)).toEqual([`${address}:m3`]);
    expect(await cursorOf(ws, address, "gmail")).toBe("1005");
  });

  it("CAP-24 an expired history id falls back to a bounded catch-up once", async () => {
    const ws = await newWorkspace();
    const address = email();
    await connect(ws, address, "rt-sync");
    const updatedAt = new Date("2026-12-01T10:00:00Z");
    await seedCursor(ws, address, "gmail", "500", updatedAt);
    await pool.query("insert into capture_items (workspace_id, source_id, sender) values ($1, $2, 'ann@x.test')", [ws, `${address}:m1`]);
    const g = fakeGoogle((c) => {
      if (c.route === "history") return c.url.searchParams.get("startHistoryId") === "500" ? fail(404) : { historyId: "900" };
      if (c.route === "profile") return { emailAddress: address, historyId: "900" };
      if (c.route === "list") return { messages: [{ id: "m1" }, { id: "m4" }] };
      return undefined;
    });
    const target = { workspaceId: ws, accountEmail: address };

    await syncGmail(gmailDeps(g.fetch), target, "at-1");
    expect(await cursorOf(ws, address, "gmail")).toBe("900");
    await syncGmail(gmailDeps(g.fetch), target, "at-1");

    const order = g.calls.map((c) => c.route);
    expect(order.indexOf("profile")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("profile")).toBeLessThan(order.indexOf("list"));
    // T minus one hour = 2026-12-01T09:00:00Z, as epoch seconds
    expect(g.of("list")[0]?.url.searchParams.get("q")).toBe(`after:${Date.UTC(2026, 11, 1, 9, 0, 0) / 1000}`);
    const starts = g.of("history").map((c) => c.url.searchParams.get("startHistoryId"));
    expect(starts.filter((s) => s === "500")).toHaveLength(1);
    expect(starts.at(-1)).toBe("900");
    expect((await items(ws)).map((r) => r.source_id)).toEqual([`${address}:m1`, `${address}:m4`]);
  });

  it("CAP-25 the calendar channel stores events then advances its sync token", async () => {
    const ws = await newWorkspace();
    const address = email();
    await connect(ws, address, "rt-sync");
    const runStart = new Date("2026-12-09T08:00:00Z");
    const g = fakeGoogle((c) => {
      if (c.route !== "calendar") return undefined;
      if (c.url.searchParams.get("syncToken") === "T1") return { items: [eventItem("e2", "e2 v2")], nextSyncToken: "T2" };
      return { items: [eventItem("e1", "e1 v1"), eventItem("e2", "e2 v1")], nextSyncToken: "T1" };
    });
    const deps = { store: store(), fetch: g.fetch, now: () => runStart };
    const target = { workspaceId: ws, accountEmail: address };

    await syncCalendar(deps, target, "at-1");
    expect(new Date(g.of("calendar")[0]?.url.searchParams.get("timeMin") ?? "").getTime()).toBe(runStart.getTime());
    expect((await events(ws, address)).map((e) => [e.source_id, e.summary])).toEqual([["e1", "e1 v1"], ["e2", "e2 v1"]]);
    expect(await cursorOf(ws, address, "calendar")).toBe("T1");

    await syncCalendar(deps, target, "at-1");
    expect((await events(ws, address)).map((e) => [e.source_id, e.summary])).toEqual([["e1", "e1 v1"], ["e2", "e2 v2"]]);
    expect(await cursorOf(ws, address, "calendar")).toBe("T2");
  });

  it("CAP-25 a failed calendar fetch keeps the token and a 410 Gone triggers one resync", async () => {
    const ws = await newWorkspace();
    const address = email();
    await connect(ws, address, "rt-sync");
    await seedCursor(ws, address, "calendar", "T1");
    await seedEvent(ws, address, "e1", "e1 old");
    let failedOnce = false;
    const g = fakeGoogle((c) => {
      if (c.route !== "calendar") return undefined;
      if (c.url.searchParams.get("syncToken") === "T1") {
        if (!failedOnce) {
          failedOnce = true;
          return fail(500);
        }
        return fail(410);
      }
      return { items: [eventItem("e1", "e1 new"), eventItem("e3", "e3 new")], nextSyncToken: "T9" };
    });
    const deps = { store: store(), fetch: g.fetch, now: () => new Date("2026-12-09T08:00:00Z") };
    const target = { workspaceId: ws, accountEmail: address };

    await attempt(syncCalendar(deps, target, "at-1"));
    expect(await cursorOf(ws, address, "calendar")).toBe("T1");
    expect((await events(ws, address)).map((e) => [e.source_id, e.summary])).toEqual([["e1", "e1 old"]]);
    const before = g.calls.length;

    await syncCalendar(deps, target, "at-1");
    const second = g.calls.slice(before).map((c) => c.url.searchParams);
    expect(second.filter((p) => p.get("syncToken") === "T1")).toHaveLength(1);
    expect(second.some((p) => p.has("timeMin"))).toBe(true);
    expect((await events(ws, address)).map((e) => [e.source_id, e.summary])).toEqual([["e1", "e1 new"], ["e3", "e3 new"]]);
    expect(await cursorOf(ws, address, "calendar")).toBe("T9");
  });

  it("CAP-21 a cancelled event becomes a tombstone and an all-day event is normalised", async () => {
    const ws = await newWorkspace();
    const address = email();
    await connect(ws, address, "rt-sync");
    await seedCursor(ws, address, "calendar", "T1");
    await seedEvent(ws, address, "e1", "Secret meeting");
    const g = fakeGoogle((c) =>
      c.route === "calendar"
        ? {
            items: [
              { id: "e1", status: "cancelled" },
              { id: "e4", status: "confirmed", summary: "Offsite", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } },
            ],
            nextSyncToken: "T2",
          }
        : undefined,
    );

    await syncCalendar({ store: store(), fetch: g.fetch }, { workspaceId: ws, accountEmail: address }, "at-1");

    const rows = await events(ws, address);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ source_id: "e1", status: "cancelled", summary: null, starts_at: null, ends_at: null });
    expect(rows[1]).toMatchObject({ source_id: "e4", status: "confirmed", summary: "Offsite", all_day: true });
    expect(rows[1]?.starts_at?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(rows[1]?.ends_at?.toISOString()).toBe("2026-12-11T00:00:00.000Z");
    expect(await cursorOf(ws, address, "calendar")).toBe("T2");
  });

  it("CAP-26 two concurrent syncs of the same event keep one row", async () => {
    const ws = await newWorkspace();
    const address = email();
    await connect(ws, address, "rt-sync");
    const s = store();
    const ev = (summary: string) => ({
      sourceId: "e1",
      status: "confirmed" as const,
      summary,
      allDay: false,
      startsAt: new Date("2026-12-10T09:00:00Z"),
      endsAt: new Date("2026-12-10T10:00:00Z"),
    });

    await Promise.all([s.upsertCalendarEvent(ws, address, ev("first")), s.upsertCalendarEvent(ws, address, ev("second"))]);

    const rows = await events(ws, address);
    expect(rows).toHaveLength(1);
    expect(["first", "second"]).toContain(rows[0]?.summary);
  });

  it("CAP-27 accounts whose token cannot be decrypted or refreshed are skipped and the others still sync", async () => {
    const ws = await newWorkspace();
    const [e1, e2, e3] = [email(), email(), email()];
    const u1 = await connect(ws, e1, "rt-u1", false);
    const u2 = await connect(ws, e2, "rt-u2");
    const u3 = await connect(ws, e3, "rt-u3");
    await seedCursor(ws, e3, "gmail", "100");
    const g = fakeGoogle((c) => {
      if (c.route === "token") return c.body.get("refresh_token") === "rt-u2" ? json({ error: "invalid_grant" }, 400) : undefined;
      if (c.route === "history") return { history: [{ messagesAdded: [{ message: { id: "m1" } }] }], historyId: "101" };
      if (c.route === "calendar") return { items: [], nextSyncToken: "c1" };
      return undefined;
    });
    const tick = () => runSyncTick({ pool, encryptionKey: key, google: { clientId: "cid", clientSecret: "cs" }, fetch: g.fetch });
    const exchanges = (rt: string) => g.of("token").filter((c) => c.body.get("refresh_token") === rt).length;

    await tick();

    const status = await pool.query("select user_id, status from mailbox_connections where workspace_id = $1", [ws]);
    expect(Object.fromEntries(status.rows.map((r) => [r.user_id, r.status]))).toMatchObject({ [u1]: "error", [u2]: "active", [u3]: "active" });
    expect((await items(ws)).map((r) => r.source_id)).toEqual([`${e3}:m1`]);
    expect(await cursorOf(ws, e3, "gmail")).toBe("101");
    for (const skipped of [e1, e2]) {
      expect(await cursorOf(ws, skipped, "gmail")).toBeUndefined();
      expect(await cursorOf(ws, skipped, "calendar")).toBeUndefined();
    }
    const listed = (await listSyncTargets(pool)).filter((t) => t.workspaceId === ws).map((t) => t.userId);
    expect(listed).not.toContain(u1);
    expect(listed).toEqual(expect.arrayContaining([u2, u3]));
    const tryU2 = exchanges("rt-u2");
    expect(tryU2).toBeGreaterThanOrEqual(1);

    await tick();
    expect(exchanges("rt-u2")).toBe(tryU2 + 1);
    expect(exchanges("rt-u1")).toBe(0);
  });

  it("CAP-28 a tick syncs accounts in two workspaces and isolates one failure", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const [ea, eb] = [email(), email()];
    const ua = await connect(a, ea, "rt-a");
    const ub = await connect(b, eb, "rt-b");
    await seedCursor(a, ea, "gmail", "10");
    await seedCursor(b, eb, "gmail", "20");
    const g = fakeGoogle((c) => {
      if (c.route === "history") {
        return c.auth === "Bearer at-rt-a" ? fail(500) : { history: [{ messagesAdded: [{ message: { id: "mb" } }] }], historyId: "21" };
      }
      if (c.route === "calendar") return { items: [], nextSyncToken: "c1" };
      return undefined;
    });

    await runSyncTick({ pool, encryptionKey: key, google: { clientId: "cid", clientSecret: "cs" }, fetch: g.fetch });

    const targets = (await listSyncTargets(pool)).filter((t) => t.workspaceId === a || t.workspaceId === b);
    expect(targets).toEqual(
      expect.arrayContaining([
        { workspaceId: a, userId: ua, accountEmail: ea },
        { workspaceId: b, userId: ub, accountEmail: eb },
      ]),
    );
    expect(targets.every((t) => Object.keys(t).sort().join() === "accountEmail,userId,workspaceId")).toBe(true);
    expect((await items(b)).map((r) => [r.source_id, r.workspace_id])).toEqual([[`${eb}:mb`, b]]);
    expect(await cursorOf(b, eb, "gmail")).toBe("21");
    expect(await cursorOf(a, ea, "gmail")).toBe("10");
    expect(await items(a)).toHaveLength(0);

    const direct = await asApp(null, "select 1 from mailbox_connections");
    expect(direct.rows).toHaveLength(0);
  });
});
