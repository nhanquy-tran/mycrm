import type pg from "pg";
import type { ExplainTotalDealView } from "@mycrm/shared";

export type TotalDeals = { total: string; count: number; truncated: boolean; deals: ExplainTotalDealView[] };

// Returns null when a stage is given and is not a stage of the workspace.
export async function listTotalDeals(client: pg.PoolClient, stageId: string | null, limit: number): Promise<TotalDeals | null> {
  if (stageId !== null) {
    const stage = await client.query("select 1 from pipeline_stages where id = $1", [stageId]);
    if (stage.rows.length === 0) return null;
  }
  const params = stageId === null ? [] : [stageId];
  const where = stageId === null ? "" : "where stage_id = $1";
  const limitParam = stageId === null ? "$1" : "$2";
  const sums = await client.query<{ total: string; count: string }>(
    `select coalesce(sum(amount), 0)::numeric(18,2)::text as total, count(*)::text as count from deals ${where}`,
    params,
  );
  const rows = await client.query<{ id: string; name: string; amount: string | null }>(
    `select id, name, amount::text as amount from deals ${where} order by deals.amount desc nulls last, deals.id limit ${limitParam}`,
    [...params, limit],
  );
  const count = Number(sums.rows[0]?.count ?? 0);
  return {
    total: sums.rows[0]?.total ?? "0.00",
    count,
    truncated: count > limit,
    deals: rows.rows.map((r) => ({ id: r.id, name: r.name, amount: r.amount })),
  };
}
