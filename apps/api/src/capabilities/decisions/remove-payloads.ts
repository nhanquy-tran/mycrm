import type pg from "pg";

export async function removeProposalPayloads(client: pg.PoolClient, keys: readonly string[]): Promise<number> {
  void client;
  void keys;
  throw new Error("not implemented");
}

export async function removeProposalSourceText(client: pg.PoolClient, keys: readonly string[]): Promise<number> {
  void client;
  void keys;
  throw new Error("not implemented");
}
