import type pg from "pg";

export async function removeQuotesForSources(client: pg.PoolClient, keys: readonly string[]): Promise<number> {
  void client;
  void keys;
  throw new Error("not implemented");
}
