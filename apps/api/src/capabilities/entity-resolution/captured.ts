import type pg from "pg";
import type { Resolved } from "./index";

export class ItemNotFoundError extends Error {}
export class ItemNotReleasedError extends Error {}

export async function resolveReleasedItem(pool: pg.Pool, input: { workspaceId: string; itemId: string }): Promise<Resolved> {
  throw new Error(`not implemented: ${input.itemId} in ${pool.totalCount}`);
}
