import type pg from "pg";

export type SetPlanResult = "missing" | "unchanged" | "changed";

export async function setPlan(_pool: pg.Pool, _workspaceId: string, _plan: string): Promise<SetPlanResult> {
  throw new Error("not implemented");
}
