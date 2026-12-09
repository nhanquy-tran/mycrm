import type pg from "pg";

export async function purgeExpiredBatches(pool: pg.Pool): Promise<number> {
  void pool;
  throw new Error("not implemented");
}
