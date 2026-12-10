import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPlan } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("workspaces setPlan (database)", () => {
  let pool: pg.Pool;
  const free = randomUUID();
  const pro = randomUUID();

  const planOf = async (id: string) =>
    (await pool.query<{ plan: string }>("select plan from workspaces where id = $1", [id])).rows[0]?.plan;
  const lastAuditId = async (id: string) =>
    Number((await pool.query<{ m: string }>("select coalesce(max(id), 0) as m from audit_events where workspace_id = $1", [id])).rows[0]?.m);
  const planAuditsAfter = async (id: string, mark: number) =>
    (
      await pool.query<{ actor_kind: string; operation: string; table_name: string }>(
        "select actor_kind, operation, table_name from audit_events where workspace_id = $1 and id > $2 and table_name = 'workspaces' and 'plan' = any(changed_columns) order by id",
        [id, mark],
      )
    ).rows;
  const auditCount = async (id: string) =>
    (await pool.query<{ n: number }>("select count(*)::int as n from audit_events where workspace_id = $1", [id])).rows[0]?.n;

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query("insert into workspaces (id, name) values ($1, 'SetPlan free')", [free]);
    await pool.query("insert into workspaces (id, name, plan) values ($1, 'SetPlan pro', 'pro')", [pro]);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [[free, pro]]);
    await pool.end();
  });

  it("PLN-08 changing the plan writes one audit event", async () => {
    const mark = await lastAuditId(free);
    await setPlan(pool, free, "pro");
    expect(await planOf(free)).toBe("pro");
    const added = await planAuditsAfter(free, mark);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ actor_kind: "system", operation: "update", table_name: "workspaces" });
  });

  it("PLN-09 setting the same plan writes nothing", async () => {
    const before = await auditCount(pro);
    await setPlan(pool, pro, "pro");
    await setPlan(pool, pro, "pro");
    expect(await auditCount(pro)).toBe(before);
    expect(await planOf(pro)).toBe("pro");
  });
});
