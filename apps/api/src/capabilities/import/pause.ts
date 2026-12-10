import type pg from "pg";

export async function clearOwnerMissing(client: pg.PoolClient, workspaceId: string): Promise<void> {
  await client.query("update hubspot_sync_state set last_error = null where workspace_id = $1 and last_error = 'owner_missing'", [workspaceId]);
}
