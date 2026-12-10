import type pg from "pg";

export async function clearOwnerMissing(client: pg.PoolClient, workspaceId: string): Promise<void> {
  void client;
  void workspaceId;
  throw new Error("not implemented");
}
