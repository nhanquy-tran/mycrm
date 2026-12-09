import { randomBytes, randomUUID } from "node:crypto";
import type { AiRouter } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import { encryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { runBackfillTick, startBackfill } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const PUBLIC_URL = "http://localhost:8090";
const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL });
const googleConfig = { clientId: "client-123.apps.googleusercontent.com", clientSecret: "shh", publicUrl: PUBLIC_URL };
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const CAL_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const DAY = 24 * 60 * 60 * 1000;
const noModel = { run: () => Promise.reject(new Error("no model call in the backfill")) } as unknown as AiRouter;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fail = (status: number) => json({ error: { code: status } }, status);
const idToken = (email: string) =>
  ["e30", Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url"), "sig"].join(".");

type Call = { route: string; url: URL; auth: string; body: URLSearchParams };
type Reply = Response | Record<string, unknown> | undefined;

const routeOf = (u: URL) => {
  const p = u.pathname;
  if (p.endsWith("/token")) return "token";
  if (/\/messages\/[^/]+$/.test(p)) return "get";
  if (p.endsWith("/messages")) return "list";
  return "other";
};

// A stand-in for Google: token endpoint (access token "at-<refresh token>"), Gmail messages.list and messages.get.
// The default list is empty and the default get is a complete message from ann@x.test.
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
    if (call.route === "list") return json({ resultSizeEstimate: 0 });
    return json({});
  }) as typeof fetch;
  return { fetch: fetchImpl, calls, of: (route: string) => calls.filter((c) => c.route === route) };
};

const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `m${from + i}`);
const listPage = (messages: string[], estimate: number, next?: string) => ({
  messages: messages.map((id) => ({ id })),
  resultSizeEstimate: estimate,
  ...(next ? { nextPageToken: next } : {}),
});

type JobRow = {
  id: string;
  connection_id: string;
  account_email: string;
  window_start: Date;
  status: string;
  page_token: string | null;
  processed: number;
  total_estimate: number | null;
  generation: number;
  started_at: Date;
  updated_at: Date;
  finished_at: Date | null;
};

describe.skipIf(!enabled)("90-day backfill (database)", () => {
  let pool: pg.Pool;
  let brokenPool: pg.Pool;
  let sweepLock: pg.PoolClient | undefined;
  const key = randomBytes(32);
  const workspaces: string[] = [];
  const users: string[] = [];
  const google = { clientId: "cid", clientSecret: "cs" };

  const appOn = (p: pg.Pool, now: () => Date, connections?: { afterConnect?: (who: { workspaceId: string; userId: string }) => Promise<void> }) =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool, session: sessionConfig },
      onboarding: { pool: p, ai: noModel, now },
      ...(connections
        ? {
            connections: {
              pool,
              session: sessionConfig,
              encryptionKey: key,
              google: { config: googleConfig, fetch: connectFetch },
              ...connections,
            },
          }
        : {}),
    });

  // the code sent to the token endpoint names the account: code "a" -> a@x.com, code "b" -> b@x.com
  const connectFetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const body = new URLSearchParams(String(init?.body ?? ""));
    if (String(input).endsWith("/revoke")) return new Response("{}", { status: 200 });
    const code = body.get("code") ?? "";
    return json({
      access_token: `ya29.at-${code}`,
      refresh_token: `rt-${code}`,
      scope: `openid email ${GMAIL_SCOPE} ${CAL_SCOPE}`,
      id_token: idToken(`${code}@x.com`),
    });
  }) as typeof fetch;

  // owner-side statements run as the system so the audit trigger accepts them
  const owner = async (sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r.rows as Record<string, unknown>[];
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const asApp = async (ctx: { ws?: string; user?: string }, sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ctx.ws) await c.query("select set_config('app.workspace_id', $1, true)", [ctx.ws]);
      if (ctx.user) await c.query("select set_config('app.user_id', $1, true)", [ctx.user]);
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      return { rows: r.rows as Record<string, unknown>[], count: r.rowCount ?? 0, code: undefined as string | undefined };
    } catch (e) {
      return { rows: [], count: 0, code: (e as { code?: string }).code };
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Backfill')", [ws]);
    return ws;
  };
  const newUser = async (ws: string) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };
  const email = () => `acct-${randomUUID()}@x.test`;

  // an active Google connection whose refresh token is "rt" (decryptable by the tick)
  const connectOwner = async (ws: string, user: string, address: string, rt: string) => {
    const rows = await owner(
      `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
       values ($1, $2, 'google', $3, array[$4, $5], $6) returning id`,
      [ws, user, address, GMAIL_SCOPE, CAL_SCOPE, encryptSecret(key, rt, `mailbox-refresh-token:${ws}:${user}`)],
    );
    return String(rows[0]?.id);
  };

  const WINDOW = new Date("2026-09-02T12:00:00Z");
  const seedJob = async (
    ws: string,
    user: string,
    conn: string,
    address: string,
    over: { status?: string; processed?: number; estimate?: number | null; startedAt?: Date; updatedAt?: Date; windowStart?: Date; finished?: Date | null } = {},
  ) => {
    await owner(
      `insert into onboarding_backfills
         (workspace_id, user_id, connection_id, account_email, window_start, status, processed, total_estimate, started_at, updated_at, finished_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ws,
        user,
        conn,
        address,
        over.windowStart ?? WINDOW,
        over.status ?? "running",
        over.processed ?? 0,
        over.estimate ?? null,
        over.startedAt ?? new Date(),
        over.updatedAt ?? new Date(),
        over.finished ?? null,
      ],
    );
  };

  // a user with a connection (token "rt-<tag>") and a running job
  const worker = async (ws: string, tag: string, over: Parameters<typeof seedJob>[4] = {}) => {
    const { user, cookie } = await newUser(ws);
    const address = email();
    const conn = await connectOwner(ws, user, address, `rt-${tag}`);
    await seedJob(ws, user, conn, address, over);
    return { ws, user, cookie, address, conn };
  };

  const jobsOf = async (user: string) =>
    (await pool.query<JobRow>("select * from onboarding_backfills where user_id = $1", [user])).rows;
  const jobOf = async (user: string) => {
    const rows = await jobsOf(user);
    expect(rows).toHaveLength(1);
    return rows[0] as JobRow;
  };
  const snapshot = async (user: string) =>
    JSON.stringify((await pool.query("select processed, page_token, status, generation, updated_at from onboarding_backfills where user_id = $1", [user])).rows);
  const heldCount = async (ws: string, prefix: string) =>
    (await pool.query("select count(*)::int as n, count(distinct source_id)::int as d from capture_items where workspace_id = $1 and source_id like $2", [ws, `${prefix}:%`]))
      .rows[0] as { n: number; d: number };
  const tick = (fetchImpl: typeof fetch, p: pg.Pool = pool) => runBackfillTick({ pool: p, encryptionKey: key, google, fetch: fetchImpl });
  const request = (app: ReturnType<typeof appOn>, method: "GET" | "POST", cookie?: string) =>
    app.request("/onboarding/backfill", { method, headers: cookie ? { cookie } : {} });
  const ownerOf = (c: Call, rt: string) => c.auth === `Bearer at-${rt}`;

  // runSyncTick sweeps every active connection in the shared CI database and marks one it cannot decrypt (another
  // file's key) as 'error'; this file and sync.db.test.ts hold one lock so a sweep never runs during the other file.
  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    brokenPool = createPool("postgres://nobody:none@127.0.0.1:1/none");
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
    await brokenPool.end();
  });

  it("ONB-20 another workspace, another user and no workspace see no backfill", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const u1 = await newUser(a);
    const u2 = await newUser(a);
    const u3 = await newUser(b);
    const u4 = await newUser(b);
    const [c1, c2, c3, c4] = [
      await connectOwner(a, u1.user, email(), "rt-20-1"),
      await connectOwner(a, u2.user, email(), "rt-20-2"),
      await connectOwner(b, u3.user, email(), "rt-20-3"),
      await connectOwner(b, u4.user, email(), "rt-20-4"),
    ];
    await seedJob(a, u1.user, c1, email());
    await seedJob(a, u2.user, c2, email());
    await seedJob(b, u3.user, c3, email());
    const ctx = { ws: a, user: u1.user };

    const seen = await asApp(ctx, "select user_id from onboarding_backfills where user_id = any($1)", [[u1.user, u2.user, u3.user]]);
    expect(seen.rows.map((r) => r.user_id)).toEqual([u1.user]);
    for (const other of [u2.user, u3.user]) {
      expect((await asApp(ctx, "update onboarding_backfills set processed = 9 where user_id = $1", [other])).count).toBe(0);
    }
    expect((await jobOf(u2.user)).processed).toBe(0);
    expect((await jobOf(u3.user)).processed).toBe(0);

    const insert = await asApp(
      ctx,
      `insert into onboarding_backfills (workspace_id, user_id, connection_id, account_email, window_start)
       values ($1, $2, $3, 'z@x.test', now())`,
      [b, u4.user, c4],
    );
    expect(insert.code).toBe("42501");

    expect((await asApp(ctx, "update onboarding_backfills set processed = 5 where user_id = $1", [u1.user])).count).toBe(1);
    for (const set of ["workspace_id = $2", "user_id = $2", "connection_id = $2"]) {
      const value = set.startsWith("connection_id") ? c2 : set.startsWith("workspace_id") ? b : u2.user;
      const moved = await asApp(ctx, `update onboarding_backfills set ${set} where user_id = $1`, [u1.user, value]);
      expect(moved.code).toBe("42501");
    }

    const none = await asApp({}, "select 1 from onboarding_backfills");
    expect(none.rows).toHaveLength(0);
  });

  it("ONB-21 start creates a running job and refuses without a connection", async () => {
    const ws = await newWorkspace();
    const u1 = await newUser(ws);
    const u2 = await newUser(ws);
    await connectOwner(ws, u1.user, email(), "rt-21");
    const clock = new Date("2026-12-01T12:00:00Z");
    const app = appOn(pool, () => clock);

    const started = await request(app, "POST", u1.cookie);
    expect(started.status).toBe(202);
    expect(await started.json()).toMatchObject({ status: "running", processed: 0, percent: 0 });
    // window start = clock minus 90 days
    expect((await jobOf(u1.user)).window_start.getTime()).toBe(clock.getTime() - 90 * DAY);

    const noConnection = await request(app, "POST", u2.cookie);
    expect(noConnection.status).toBe(404);
    expect(await noConnection.json()).toEqual({ error: "not_connected" });
    expect(await jobsOf(u2.user)).toHaveLength(0);

    expect((await request(app, "POST")).status).toBe(401);

    const down = await request(appOn(brokenPool, () => clock), "POST", u1.cookie);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ error: "unavailable" });
  });

  it("ONB-22 two concurrent starts create one job and keep progress", async () => {
    const ws = await newWorkspace();
    const first = await newUser(ws);
    const second = await newUser(ws);
    const clock = new Date("2026-12-01T12:00:00Z");
    await connectOwner(ws, first.user, email(), "rt-22a");
    await connectOwner(ws, second.user, email(), "rt-22b");
    expect((await request(appOn(pool, () => clock), "POST", first.cookie)).status).toBe(202);
    await owner("update onboarding_backfills set processed = 40 where user_id = $1", [first.user]);
    const original = (await jobOf(first.user)).window_start.getTime();

    const later = appOn(pool, () => new Date(clock.getTime() + 3 * DAY));
    const again = await request(later, "POST", first.cookie);
    expect(await again.json()).toMatchObject({ processed: 40 });
    const row = await jobOf(first.user);
    expect(row.window_start.getTime()).toBe(original);
    expect(row.processed).toBe(40);

    const [x, y] = await Promise.all([request(later, "POST", second.cookie), request(later, "POST", second.cookie)]);
    expect([x.status, y.status]).toEqual([202, 202]);
    expect(await x.json()).toEqual(await y.json());
    expect(await jobsOf(second.user)).toHaveLength(1);
  });

  it("ONB-23 progress reports percent, remaining time and stalled", async () => {
    const ws = await newWorkspace();
    const T = new Date("2026-01-01T12:00:00Z");
    const ago = (ms: number) => new Date(T.getTime() - ms);
    const MIN = 60_000;
    const HOUR = 60 * MIN;
    const one = await worker(ws, "23-1", { processed: 250, estimate: 1000, startedAt: ago(100_000), updatedAt: T });
    const two = await worker(ws, "23-2", { processed: 1200, estimate: 1000, startedAt: ago(HOUR), updatedAt: ago(11 * MIN) });
    const three = await worker(ws, "23-3", { processed: 10, estimate: 100, startedAt: ago(HOUR), updatedAt: ago(10 * MIN) });
    const four = await worker(ws, "23-4", { status: "done", processed: 80, estimate: 80, startedAt: ago(48 * HOUR), updatedAt: ago(24 * HOUR), finished: ago(24 * HOUR) });
    const app = appOn(pool, () => T);
    const view = async (w: { cookie: string }) => {
      const res = await request(app, "GET", w.cookie);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toMatch(/page_token|pageToken|window_start|windowStart|generation/);
      return JSON.parse(text) as Record<string, unknown>;
    };

    // 100 s elapsed, 250 of 1000 done: floor(25)=25 percent, (1000-250)*100/250 = 300 s left
    expect(await view(one)).toMatchObject({ percent: 25, secondsRemaining: 300, stalled: false, processed: 250, estimate: 1000 });
    expect(await view(two)).toMatchObject({ estimate: 1200, percent: 99, stalled: true });
    expect(await view(three)).toMatchObject({ stalled: false });
    expect(await view(four)).toMatchObject({ status: "done", percent: 100, secondsRemaining: null, stalled: false });
  });

  it("ONB-23 no job, no session and a database failure are refused", async () => {
    const ws = await newWorkspace();
    const u = await newUser(ws);
    await connectOwner(ws, u.user, email(), "rt-23n");
    const app = appOn(pool, () => new Date());

    const none = await request(app, "GET", u.cookie);
    expect(none.status).toBe(404);
    const noneBody = await none.text();
    expect(JSON.parse(noneBody)).toEqual({ error: "no_backfill" });

    const anonymous = await request(app, "GET");
    expect(anonymous.status).toBe(401);

    const down = await request(appOn(brokenPool, () => new Date()), "GET", u.cookie);
    expect(down.status).toBe(503);
    const downBody = await down.text();
    expect(JSON.parse(downBody)).toEqual({ error: "unavailable" });

    for (const body of [noneBody, await anonymous.text(), downBody]) expect(body).not.toMatch(/page_token|window_start/);
  });

  it("ONB-24 a tick enqueues the window's pages and records progress", async () => {
    const ws = await newWorkspace();
    const w = await worker(ws, "24");
    const g = fakeGoogle((c) => {
      if (c.route !== "list" || !ownerOf(c, "rt-24")) return undefined;
      return c.url.searchParams.get("pageToken") === "p2" ? listPage(ids(101, 130), 130) : listPage(ids(1, 100), 130, "p2");
    });

    await tick(g.fetch);

    const lists = g.of("list").filter((c) => ownerOf(c, "rt-24"));
    // window start 2026-09-02T12:00:00Z as epoch seconds
    const after = `after:${Date.UTC(2026, 8, 2, 12, 0, 0) / 1000}`;
    expect(lists.map((c) => c.url.searchParams.get("q"))).toEqual([after, after]);
    expect(lists.map((c) => c.url.searchParams.get("pageToken"))).toEqual([null, "p2"]);
    expect(lists.every((c) => c.url.searchParams.get("maxResults") === "100")).toBe(true);
    expect(await heldCount(ws, w.address)).toEqual({ n: 130, d: 130 });
    const held = await pool.query("select source_id from capture_items where workspace_id = $1 and source_id = $2", [ws, `${w.address}:m1`]);
    expect(held.rows).toHaveLength(1);
    const row = await jobOf(w.user);
    expect(row).toMatchObject({ processed: 130, total_estimate: 130, status: "done", page_token: null });
    expect(row.finished_at).not.toBeNull();
  });

  it("ONB-25 a failed page is retried once and a racing checkpoint does not double count", async () => {
    const ws = await newWorkspace();
    const w = await worker(ws, "25");
    let failedOnce = false;
    const g = fakeGoogle((c) => {
      if (c.route === "list" && ownerOf(c, "rt-25")) {
        return c.url.searchParams.get("pageToken") === "p2" ? listPage(ids(101, 130), 130) : listPage(ids(1, 100), 130, "p2");
      }
      if (c.route === "get" && c.url.pathname.endsWith("/m101") && !failedOnce) {
        failedOnce = true;
        return fail(500);
      }
      return undefined;
    });

    await tick(g.fetch);
    expect(await jobOf(w.user)).toMatchObject({ page_token: "p2", processed: 100, status: "running" });

    await Promise.all([tick(g.fetch), tick(g.fetch)]);

    expect(await heldCount(ws, w.address)).toEqual({ n: 130, d: 130 });
    expect(await jobOf(w.user)).toMatchObject({ processed: 130, status: "done" });
  });

  it("ONB-26 an empty mailbox finishes immediately and done jobs are left alone", async () => {
    const ws = await newWorkspace();
    const empty = await worker(ws, "26-empty");
    const finished = await worker(ws, "26-done", { status: "done", processed: 80, estimate: 80, finished: new Date() });
    const g = fakeGoogle((c) => (c.route === "list" ? { resultSizeEstimate: 0 } : undefined));
    const before = await snapshot(finished.user);

    await tick(g.fetch);

    const row = await jobOf(empty.user);
    expect(row).toMatchObject({ status: "done", processed: 0 });
    expect(row.finished_at).not.toBeNull();
    const res = await request(appOn(pool, () => new Date()), "GET", empty.cookie);
    expect(await res.json()).toMatchObject({ status: "done", percent: 100, processed: 0 });
    expect(g.of("list").filter((c) => ownerOf(c, "rt-26-done"))).toHaveLength(0);
    expect(await snapshot(finished.user)).toBe(before);
  });

  it("ONB-27 one failing account does not stop the others", async () => {
    const pair = async (tag: string) => {
      const a = await worker(await newWorkspace(), `${tag}-a`);
      const b = await worker(await newWorkspace(), `${tag}-b`);
      return { a, b, rtA: `rt-${tag}-a`, rtB: `rt-${tag}-b` };
    };
    const listB = (c: Call, rtB: string): Reply => (c.route === "list" && ownerOf(c, rtB) ? listPage(["m1", "m2", "m3"], 3) : undefined);

    // first run: A's token exchange fails
    const one = await pair("27x");
    const g1 = fakeGoogle((c) => {
      if (c.route === "token" && c.body.get("refresh_token") === one.rtA) return json({ error: "invalid_grant" }, 400);
      return listB(c, one.rtB);
    });
    const beforeOne = await snapshot(one.a.user);
    await expect(tick(g1.fetch)).resolves.toBeUndefined();
    expect(await snapshot(one.a.user)).toBe(beforeOne);
    expect(await heldCount(one.a.ws, one.a.address)).toEqual({ n: 0, d: 0 });
    expect(await jobOf(one.b.user)).toMatchObject({ processed: 3, status: "done" });
    expect(await heldCount(one.b.ws, one.b.address)).toEqual({ n: 3, d: 3 });

    // second run: A's Gmail list returns a body that is not JSON
    const two = await pair("27y");
    const g2 = fakeGoogle((c) => {
      if (c.route === "list" && ownerOf(c, two.rtA)) return new Response("<html>not json</html>", { status: 200 });
      return listB(c, two.rtB);
    });
    const beforeTwo = await snapshot(two.a.user);
    await expect(tick(g2.fetch)).resolves.toBeUndefined();
    expect(await snapshot(two.a.user)).toBe(beforeTwo);
    expect(await heldCount(two.a.ws, two.a.address)).toEqual({ n: 0, d: 0 });
    expect(await jobOf(two.b.user)).toMatchObject({ processed: 3, status: "done" });
    expect(await heldCount(two.b.ws, two.b.address)).toEqual({ n: 3, d: 3 });

    // third run: the account listing rejects, so nothing is requested or written
    const three = await pair("27z");
    const g3 = fakeGoogle((c) => listB(c, three.rtB));
    const beforeThree = [await snapshot(three.a.user), await snapshot(three.b.user)];
    await expect(tick(g3.fetch, brokenPool)).resolves.toBeUndefined();
    expect(g3.calls).toHaveLength(0);
    expect([await snapshot(three.a.user), await snapshot(three.b.user)]).toEqual(beforeThree);
    expect(await heldCount(three.b.ws, three.b.address)).toEqual({ n: 0, d: 0 });
  });

  it("ONB-28 messages with missing fields are counted and the job still finishes", async () => {
    const ws = await newWorkspace();
    const w = await worker(ws, "28");
    const g = fakeGoogle((c) => {
      if (c.route === "list" && ownerOf(c, "rt-28")) return listPage(["m1", "m2", "m3", "m4"], 4);
      if (c.route !== "get") return undefined;
      const id = c.url.pathname.split("/").pop();
      if (id === "m2") return { id, payload: { headers: [{ name: "From", value: "bob@x.test" }] } };
      if (id === "m3") return { id, snippet: "no sender", payload: { headers: [{ name: "Subject", value: "no from" }] } };
      if (id === "m4") return fail(404);
      return undefined;
    });

    await tick(g.fetch);

    const held = await pool.query("select source_id, sender, subject, snippet from capture_items where workspace_id = $1 and source_id like $2 order by source_id", [
      ws,
      `${w.address}:%`,
    ]);
    expect(held.rows).toEqual([
      { source_id: `${w.address}:m1`, sender: "ann@x.test", subject: "subj-m1", snippet: "snip-m1" },
      { source_id: `${w.address}:m2`, sender: "bob@x.test", subject: null, snippet: null },
    ]);
    expect(await jobOf(w.user)).toMatchObject({ processed: 4, status: "done" });
  });

  it("ONB-29 connect starts a job, re-consent keeps it, a switch or a reconnect restarts it", async () => {
    const ws = await newWorkspace();
    const u = await newUser(ws);
    let clock = new Date("2026-12-01T12:00:00Z");
    const now = () => clock;
    const app = appOn(pool, now, { afterConnect: (who) => startBackfill(pool, who, now).then(() => undefined) });
    const connect = async (a: ReturnType<typeof appOn>, who: { cookie: string }, code: string) => {
      const s = await a.request("/connections/google/start", { headers: { cookie: who.cookie } });
      const state = new URL(s.headers.get("location") ?? "").searchParams.get("state") ?? "";
      const mine = s.headers.getSetCookie().find((c) => c.startsWith("mycrm_connect="))?.split(";")[0] ?? "";
      return a.request(`/connections/google/callback?${new URLSearchParams({ code, state })}`, { headers: { cookie: `${who.cookie}; ${mine}` } });
    };
    const connectionId = async (user: string) =>
      String((await pool.query("select id from mailbox_connections where user_id = $1", [user])).rows[0]?.id);
    const finish = () => owner("update onboarding_backfills set status = 'done', processed = 40, page_token = 'pt' where user_id = $1", [u.user]);

    // first connect: one running job for the connection
    await connect(app, u, "a");
    const first = await jobOf(u.user);
    expect(first).toMatchObject({ status: "running", processed: 0, account_email: "a@x.com", connection_id: await connectionId(u.user) });

    // re-consent as the same account keeps the job and its progress
    await finish();
    await connect(app, u, "a");
    expect(await jobOf(u.user)).toMatchObject({ id: first.id, status: "done", processed: 40 });

    // switching account resets to a new 90-day window from zero, and so does switching back
    for (const [code, address] of [["b", "b@x.com"], ["a", "a@x.com"]] as const) {
      clock = new Date(clock.getTime() + DAY);
      await connect(app, u, code);
      const row = await jobOf(u.user);
      expect(row).toMatchObject({ account_email: address, status: "running", processed: 0, page_token: null });
      expect(row.window_start.getTime()).toBe(clock.getTime() - 90 * DAY);
      await finish();
    }

    // disconnect deletes the job with the connection; a reconnect starts a new one
    const oldConnection = await connectionId(u.user);
    const removed = await app.request("/connections/google?confirm=true", { method: "DELETE", headers: { cookie: u.cookie } });
    expect(removed.status).toBe(200);
    expect(await jobsOf(u.user)).toHaveLength(0);
    await connect(app, u, "a");
    const fresh = await jobOf(u.user);
    expect(fresh.connection_id).toBe(await connectionId(u.user));
    expect(fresh.connection_id).not.toBe(oldConnection);
    expect(fresh).toMatchObject({ processed: 0, status: "running" });

    // a failing start does not fail the connect
    const v = await newUser(ws);
    const broken = appOn(pool, now, { afterConnect: () => Promise.reject(new Error("boom")) });
    const res = await connect(broken, v, "a");
    expect(res.headers.get("location")).toBe(`${PUBLIC_URL}/settings/connections?connected=google`);
    expect((await pool.query("select 1 from mailbox_connections where user_id = $1", [v.user])).rows).toHaveLength(1);
  });
});
