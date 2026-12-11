import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { readPlanUsage } from "./usage";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("plan usage (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const deps = () => ({
    inWorkspace: ((id: string, fn: (c: pg.PoolClient) => Promise<unknown>) => withWorkspace(pool, id, fn)) as never,
    defaultCapMicroUsd: 25_000_000,
  });

  const newWorkspace = async (members: number, plan = "free") => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name, plan) values ($1, 'Plan usage', $2)", [ws, plan]);
    for (let i = 0; i < members; i++) {
      const user = randomUUID();
      users.push(user);
      await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
      await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    }
    return ws;
  };

  const setLevel = (ws: string, actionClass: string, level: string) =>
    pool.query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, $2, $3)", [ws, actionClass, level]);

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

  it("PLN-39 only classes raised above their default are counted", async () => {
    const free = await newWorkspace(1, "free");
    const pro = await newWorkspace(1, "pro");
    const fresh = await newWorkspace(1, "free");
    for (const ws of [free, pro]) {
      await setLevel(ws, "merge", "do_silently");
      await setLevel(ws, "delete", "suggest");
    }
    // merge (default suggest) raised to do_silently counts; delete raised to suggest stays below do_and_tell
    const freeView = await readPlanUsage(deps(), free);
    expect(freeView.plan).toBe("free");
    expect(freeView.usage.actionClasses).toEqual({ used: 1, limit: 1, reached: true });
    const proView = await readPlanUsage(deps(), pro);
    expect(proView.plan).toBe("pro");
    expect(proView.usage.actionClasses).toEqual({ used: 1, limit: null, reached: false });
    const freshView = await readPlanUsage(deps(), fresh);
    expect(freshView.usage.actionClasses).toEqual({ used: 0, limit: 1, reached: false });
  });

  it("PLN-40 another workspace is not counted", async () => {
    const a = await newWorkspace(2);
    const b = await newWorkspace(5);
    await setLevel(b, "stage_move", "do_silently");
    await setLevel(b, "internal_write", "off");
    // A has no rows, and defaults do not count; B's stage_move would
    const view = await readPlanUsage(deps(), a);
    expect(view.usage.actionClasses.used).toBe(0);
    expect(view.usage.people.count).toBe(2);

    // as the app role with no workspace set, nothing is visible
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role mycrm_app");
      const levels = await client.query("select 1 from autonomy_settings");
      const members = await client.query("select 1 from workspace_members");
      expect([levels.rows.length, members.rows.length]).toEqual([0, 0]);
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }
  });

  it("PLN-42 members are counted", async () => {
    const ws = await newWorkspace(3);
    for (const plan of ["free", "pro", "team"]) {
      await pool.query("update workspaces set plan = $2 where id = $1", [ws, plan]);
      const view = await readPlanUsage(deps(), ws);
      expect([plan, view.usage.people]).toEqual([plan, { count: 3, limit: null }]);
    }
  });
});
