import type pg from "pg";
import { withWorkspace } from "../workspaces";
import { parsePlan, type Plan } from "./entitlements";

export async function getWorkspacePlan(pool: pg.Pool, workspaceId: string): Promise<Plan> {
  const rows = await withWorkspace(pool, workspaceId, async (client) => {
    const r = await client.query<{ plan: unknown }>("select plan from workspaces where id = $1", [workspaceId]);
    return r.rows;
  });
  return parsePlan(rows[0]?.plan);
}

export async function getWorkspacePlanWith(client: pg.PoolClient): Promise<Plan> {
  throw new Error(`not implemented: ${typeof client}`);
}
