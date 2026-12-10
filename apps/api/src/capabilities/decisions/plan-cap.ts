import type pg from "pg";
import type { Plan } from "../plans";

export async function lowerStoredLevels(
  client: Pick<pg.PoolClient, "query">,
  workspaceId: string,
  plan: Plan,
): Promise<number> {
  void [client, workspaceId, plan];
  throw new Error("not implemented");
}
