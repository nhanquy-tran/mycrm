import type pg from "pg";

export type WorkspaceRole = "admin" | "member" | "viewer";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function inTransaction<T>(
  pool: pg.Pool,
  workspaceId: string | null,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role mycrm_app");
    if (workspaceId !== null) {
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
    }
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    try {
      await client.query("rollback");
    } catch {
      // the original error is the one to report
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function withWorkspace<T>(
  pool: pg.Pool,
  workspaceId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
  return inTransaction(pool, workspaceId, fn);
}

export async function withAppRole<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return inTransaction(pool, null, fn);
}
