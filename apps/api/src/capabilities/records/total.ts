import type pg from "pg";
import type { ExplainTotalDealView } from "@mycrm/shared";

export type TotalDeals = { total: string; count: number; truncated: boolean; deals: ExplainTotalDealView[] };

// Returns null when a stage is given and is not a stage of the workspace.
export async function listTotalDeals(client: pg.PoolClient, stageId: string | null, limit: number): Promise<TotalDeals | null> {
  void client;
  void stageId;
  void limit;
  throw new Error("not implemented");
}
