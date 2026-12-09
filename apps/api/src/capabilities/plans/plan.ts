import type pg from "pg";
import type { Plan } from "./entitlements";

export async function getWorkspacePlan(_pool: pg.Pool, _workspaceId: string): Promise<Plan> {
  throw new Error("not implemented");
}
