import { randomUUID } from "node:crypto";
import { databaseEnabled, useDatabase } from "@mycrm/db/testing";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { readPlanUsage } from "./usage";

describe.skipIf(!databaseEnabled)("plan usage (database)", () => {
  const { pool, addMember, trackWorkspace } = useDatabase();

  const deps = () => ({
    inWorkspace: ((id: string, fn: (c: pg.PoolClient) => Promise<unknown>) => withWorkspace(pool, id, fn)) as never,
    defaultCapMicroUsd: 25_000_000,
  });

  const newWorkspace = async (members: number, plan = "free") => {
    const ws = randomUUID();
    trackWorkspace(ws);
    await pool.query("insert into workspaces (id, name, plan) values ($1, 'Plan usage', $2)", [ws, plan]);
    for (let i = 0; i < members; i++) await addMember(ws, "member");
    return ws;
  };

  const setLevel = (ws: string, actionClass: string, level: string) =>
    pool.query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, $2, $3)", [ws, actionClass, level]);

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
