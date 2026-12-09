import pg from "pg";

export { migrate, orderMigrations } from "./migrate";

export function createPool(connectionString: string, options: { max?: number; connectionTimeoutMillis?: number } = {}): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10, connectionTimeoutMillis: options.connectionTimeoutMillis });
  // An idle client the server closes (restart, failover, admin terminate) is dropped from the pool; without a listener pg throws.
  pool.on("error", (err: Error & { code?: string }) => {
    console.warn(`postgres idle client error ${err.code ?? ""}: ${err.message}`);
  });
  return pool;
}

export async function ping(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query("select 1");
    return true;
  } catch {
    return false;
  }
}
