import type pg from "pg";
import { withWorkspace } from "../workspaces";
import { parsePlan, type Plan } from "./entitlements";

export async function getWorkspacePlan(pool: pg.Pool, workspaceId: string): Promise<Plan> {
  return withWorkspace(pool, workspaceId, (client) => getWorkspacePlanWith(client));
}

/** Reads the plan of the client's workspace (set by `app.workspace_id`) on the caller's connection. */
export async function getWorkspacePlanWith(client: pg.PoolClient): Promise<Plan> {
  const r = await client.query<{ plan: unknown }>(
    "select plan from workspaces where id = nullif(current_setting('app.workspace_id', true), '')::uuid",
  );
  return parsePlan(r.rows[0]?.plan);
}
