import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type { AiEgressRowView } from "@mycrm/shared";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Page = { rows: AiEgressRowView[]; next: string | null };

describe.skipIf(!enabled)("ai egress routes (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const inWorkspace = (id: string, fn: (c: pg.PoolClient) => Promise<unknown>, actor?: { kind: "person" | "agent" | "system"; id: string | null }) =>
    withWorkspace(pool, id, fn, actor) as Promise<never>;

  const appFor = () => createApp({ dbReady: async () => true, workspaces: { pool, session }, aiEgress: { inWorkspace } });

  const addUser = async (ws: string, role: "admin" | "member") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return made.cookie.split(";")[0] ?? "";
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Egress routes')", [ws]);
    return { ws, admin: await addUser(ws, "admin") };
  };

  // owner-side seed as the system so the audit trigger accepts it; 1 second apart, newest has the highest n
  const seedRows = async (ws: string, count: number) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(
        `insert into ai_egress_log (workspace_id, call_id, task, purpose, autonomy_class, data_classes, provider,
           endpoint_host, model, tier_requested, tier_used, actor_kind, started_at, outcome, finished_at)
         select $1, gen_random_uuid(), 'classify-thread', 'Seed', 'read', array['mail_body'], 'fake',
           'fake.invalid', 'fake-small', 'small', 'small', 'system',
           now() - make_interval(secs => n), 'ok', now()
         from generate_series(1, $2::int) n`,
        [ws, count],
      );
      await c.query("commit");
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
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

  it("AIR-45 pages are bounded and members are refused", async () => {
    const { ws, admin } = await newWorkspace();
    const member = await addUser(ws, "member");
    await seedRows(ws, 120);
    const app = appFor();

    const first = await app.request("/ai/egress?limit=100", { headers: { cookie: admin } });
    expect(first.status).toBe(200);
    const page1 = (await first.json()) as Page;
    expect(page1.rows).toHaveLength(100);
    expect(page1.next).toEqual(expect.any(String));
    const times = page1.rows.map((r) => Date.parse(r.startedAt));
    expect(times).toEqual([...times].sort((x, y) => y - x)); // newest first

    const second = await app.request(`/ai/egress?limit=100&before=${page1.next}`, { headers: { cookie: admin } });
    expect(second.status).toBe(200);
    const page2 = (await second.json()) as Page;
    expect(page2.rows).toHaveLength(20); // 120 - 100 = 20
    expect(page2.next).toBeNull();

    const ids = [...page1.rows, ...page2.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(120);
    expect(page1.rows[0]).not.toHaveProperty("workspaceId");

    expect((await app.request("/ai/egress?limit=100", { headers: { cookie: member } })).status).toBe(403);
    // never more than 100 rows, whatever the caller asks
    const big = (await (await app.request("/ai/egress?limit=500", { headers: { cookie: admin } })).json()) as Page;
    expect(big.rows.length).toBeLessThanOrEqual(100);
  });

  it("AIR-45 the egress route answers through createApp with the aiEgress deps", async () => {
    const { admin } = await newWorkspace();
    const mounted = await appFor().request("/ai/egress", { headers: { cookie: admin } });
    expect(mounted.status).toBe(200);
    expect(await mounted.json()).toEqual({ rows: [], next: null });

    const bare = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    expect((await bare.request("/ai/egress", { headers: { cookie: admin } })).status).toBe(404);
  });
});
