import type pg from "pg";

export async function removeQuotesForSources(client: pg.PoolClient, keys: readonly string[]): Promise<number> {
  if (keys.length === 0) return 0;
  const r = await client.query<{ n: number }>("select public.evidence_remove_quotes($1::text[]) as n", [keys]);
  return r.rows[0]?.n ?? 0;
}
