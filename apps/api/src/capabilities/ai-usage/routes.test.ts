import { randomUUID } from "node:crypto";
import { parseDefaultCap } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
const USD = 1_000_000;

describe.skipIf(!enabled)("ai usage routes (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const inWorkspace = (id: string, fn: (c: pg.PoolClient) => Promise<unknown>, actor?: { kind: "person" | "agent" | "system"; id: string | null }) =>
    withWorkspace(pool, id, fn, actor) as Promise<never>;

  const appFor = (defaultCapMicroUsd: number) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session }, aiUsage: { inWorkspace, defaultCapMicroUsd } });

  const newWorkspace = async (role: "admin" | "member") => {
    const ws = randomUUID();
    const user = randomUUID();
    workspaces.push(ws);
    users.push(user);
    await pool.query("insert into workspaces (id, name) values ($1, 'Usage routes')", [ws]);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { ws, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const addMember = async (ws: string, role: "member") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return made.cookie.split(";")[0] ?? "";
  };

  const seed = async (text: string, params: unknown[]) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(text, params);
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

  it("AIR-36 default cap, admin update and member refusal", async () => {
    // an unset or invalid AI_DEFAULT_MONTHLY_CAP_USD means 25 USD, never "no cap"
    for (const bad of ["abc", "", "0", "-5", undefined]) {
      expect([bad, parseDefaultCap(bad)]).toEqual([bad, 25 * USD]);
    }
    expect(parseDefaultCap("50")).toBe(50 * USD);

    const { ws, cookie: admin } = await newWorkspace("admin");
    const member = await addMember(ws, "member");
    const app = appFor(parseDefaultCap("abc"));
    const put = (cookie: string, body: unknown) =>
      app.request("/ai/budget", {
        method: "PUT",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    const first = await app.request("/ai/usage", { headers: { cookie: admin } });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ capUsd: 25 });

    const updated = await put(admin, { monthlyCapUsd: 50 });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ capUsd: 50 });

    for (const bad of [0, 10001, -1, "abc", null]) {
      const res = await put(admin, { monthlyCapUsd: bad });
      expect([String(bad), res.status]).toEqual([String(bad), 400]);
    }
    expect((await put(member, { monthlyCapUsd: 80 })).status).toBe(403);

    const stored = await pool.query("select monthly_cap_micro_usd::text as cap from ai_budgets where workspace_id = $1", [ws]);
    expect(stored.rows).toEqual([{ cap: "50000000" }]);
  });

  it("AIR-37 the meter reports step_down at 85%", async () => {
    const { ws, cookie } = await newWorkspace("admin");
    await seed("insert into ai_budgets (workspace_id, monthly_cap_micro_usd) values ($1, $2)", [ws, 20 * USD]);
    await seed(
      "insert into ai_spend_months (workspace_id, month, spent_micro_usd, calls) values ($1, date_trunc('month', now() at time zone 'utc')::date, $2, 3)",
      [ws, 17 * USD],
    );
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const res = await appFor(25 * USD).request("/ai/usage", { headers: { cookie } });
    expect(res.status).toBe(200);
    // 17 / 20 = 85%
    expect(await res.json()).toEqual({ month, spentUsd: 17, capUsd: 20, percent: 85, state: "step_down" });
  });

  it("AIR-37 the usage route answers through createApp with the aiUsage deps", async () => {
    const { cookie } = await newWorkspace("admin");
    const mounted = await appFor(25 * USD).request("/ai/usage", { headers: { cookie } });
    expect(mounted.status).toBe(200);
    expect(await mounted.json()).toMatchObject({ capUsd: 25 });

    const bare = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    expect((await bare.request("/ai/usage", { headers: { cookie } })).status).toBe(404);
  });
});
