import { randomBytes, randomUUID } from "node:crypto";
import type { AiRouter } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import { encryptSecret } from "@mycrm/shared/secrets";
import type { FirstValueView } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const CAL_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const noModel = { run: () => Promise.reject(new Error("no model call in first value")) } as unknown as AiRouter;
const NOW = new Date("2026-12-09T12:00:00Z");
const secondsAgo = (n: number) => new Date(NOW.getTime() - n * 1000);
const PATH = "/onboarding/first-value";

describe.skipIf(!enabled)("first value route (database)", () => {
  let pool: pg.Pool;
  let brokenPool: pg.Pool;
  let sweepLocks: pg.PoolClient | undefined;
  const key = randomBytes(32);
  const workspaces: string[] = [];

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

  const newMember = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'First value route')", [ws]);
    const user = randomUUID();
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
    return { ws, user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const connect = async (m: { ws: string; user: string }) => {
    const address = `acct-${randomUUID()}@x.test`;
    const rows = await owner(
      `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
       values ($1, $2, 'google', $3, array[$4, $5], $6) returning id`,
      [m.ws, m.user, address, GMAIL_SCOPE, CAL_SCOPE, encryptSecret(key, "rt", `mailbox-refresh-token:${m.ws}:${m.user}`)],
    );
    return { id: String(rows[0]?.id), address };
  };

  const job = async (m: { ws: string; user: string }, status: "running" | "done", startedSecondsAgo: number) => {
    const conn = await connect(m);
    await owner(
      `insert into onboarding_backfills (workspace_id, user_id, connection_id, account_email, window_start, status, started_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [m.ws, m.user, conn.id, conn.address, secondsAgo(90 * 86400), status, secondsAgo(startedSecondsAgo)],
    );
  };

  const addDeal = (ws: string) =>
    owner("insert into deals (workspace_id, name, updated_at) values ($1, 'Deal', $2)", [ws, secondsAgo(60)]);

  const appOn = (p: pg.Pool, withDeps = true) =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool, session: sessionConfig },
      ...(withDeps ? { onboarding: { pool: p, ai: noModel, now: () => NOW } } : {}),
    });
  const get = (app: ReturnType<typeof appOn>, cookie?: string) => app.request(PATH, { headers: cookie ? { cookie } : {} });

  // A sync or backfill sweep over every connection in the shared database must not run against these rows.
  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    brokenPool = createPool("postgres://nobody:none@127.0.0.1:1/none");
    sweepLocks = await pool.connect();
    await sweepLocks.query("select pg_advisory_lock(hashtext('mycrm-test:connection-sweep'))");
    await sweepLocks.query("select pg_advisory_lock(hashtext('mycrm-global-sweep'))");
  }, 120_000);

  afterAll(async () => {
    if (!pool) return;
    if (workspaces.length) await owner("delete from workspaces where id = any($1)", [workspaces]);
    if (sweepLocks) {
      await sweepLocks.query("select pg_advisory_unlock_all()");
      sweepLocks.release();
    }
    await brokenPool.end().catch(() => undefined);
    await pool.end();
  });

  it("ONB-32 readiness, backfill status and the 15-minute target", async () => {
    const cases = [
      { status: "running" as const, started: 900, deal: true, within: true, ready: true, elapsed: 900, backfill: "running" },
      { status: "done" as const, started: 901, deal: true, within: false, ready: true, elapsed: 901, backfill: "done" },
      { status: "running" as const, started: 60, deal: false, within: false, ready: false, elapsed: 60, backfill: "running" },
      { status: null, started: 0, deal: true, within: false, ready: true, elapsed: null, backfill: null },
    ];
    const app = appOn(pool);
    for (const c of cases) {
      const m = await newMember();
      if (c.status) await job(m, c.status, c.started);
      else await connect(m);
      if (c.deal) await addDeal(m.ws);

      const res = await get(app, m.cookie);
      expect(res.status).toBe(200);
      const body = (await res.json()) as FirstValueView;
      expect({ within: body.withinTarget, ready: body.ready, elapsed: body.elapsedSeconds, backfill: body.backfillStatus }).toEqual({
        within: c.within,
        ready: c.ready,
        elapsed: c.elapsed,
        backfill: c.backfill,
      });
      expect(body.deals).toHaveLength(c.deal ? 1 : 0);
    }
  });

  it("ONB-33 401, 404 and 503", async () => {
    const app = appOn(pool);
    expect((await get(app)).status).toBe(401);

    const none = await newMember();
    const notConnected = await get(app, none.cookie);
    expect(notConnected.status).toBe(404);
    expect(await notConnected.json()).toEqual({ error: "not_connected" });

    const failing = await newMember();
    await job(failing, "running", 30);
    await addDeal(failing.ws);
    const broken = await get(appOn(brokenPool), failing.cookie);
    expect(broken.status).toBe(503);
    const body = (await broken.json()) as Record<string, unknown>;
    expect(body).toEqual({ error: "unavailable" });
    expect(body.deals).toBeUndefined();
    expect(body.contacts).toBeUndefined();
  });

  it("ONB-39 the route answers through createApp and the page renders the panel", async () => {
    const m = await newMember();
    await connect(m);

    const res = await get(appOn(pool), m.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ready: false, deals: [], contacts: [], elapsedSeconds: null, withinTarget: false, backfillStatus: null });

    expect((await get(appOn(pool, false), m.cookie)).status).toBe(404);
  });
});
