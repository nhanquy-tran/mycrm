import type pg from "pg";

export async function removeProposalQuotes(client: pg.PoolClient, keys: readonly string[]): Promise<number> {
  void client;
  void keys;
  throw new Error("not implemented");
}
