import type pg from "pg";

export type SetPlanResult = "missing" | "unchanged" | "changed";

export async function setPlan(pool: pg.Pool, workspaceId: string, plan: string): Promise<SetPlanResult> {
  const updated = await pool.query("update workspaces set plan = $2 where id = $1 and plan is distinct from $2", [workspaceId, plan]);
  if (updated.rowCount) return "changed";
  const found = await pool.query("select 1 from workspaces where id = $1", [workspaceId]);
  return found.rowCount ? "unchanged" : "missing";
}
