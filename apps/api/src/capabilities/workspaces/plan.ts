import type pg from "pg";

// Runs `work` in one owner-role transaction: commit on success, rollback and rethrow on any error.
export async function inOwnerTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type SetPlanResult = "missing" | "unchanged" | "changed";

export async function setPlan(db: Pick<pg.Pool, "query">, workspaceId: string, plan: string): Promise<SetPlanResult> {
  const updated = await db.query("update workspaces set plan = $2 where id = $1 and plan is distinct from $2", [workspaceId, plan]);
  if (updated.rowCount) return "changed";
  const found = await db.query("select 1 from workspaces where id = $1", [workspaceId]);
  return found.rowCount ? "unchanged" : "missing";
}
