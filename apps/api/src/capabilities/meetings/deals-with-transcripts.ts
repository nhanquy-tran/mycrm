import type pg from "pg";

/** Which of the deal ids have a linked transcript. Read-only; runs in the caller's workspace. */
export async function dealsWithTranscripts(client: Pick<pg.PoolClient, "query">, dealIds: string[]): Promise<Set<string>> {
  if (dealIds.length === 0) return new Set();
  const r = await client.query<{ deal_id: string }>("select distinct deal_id from transcripts where deal_id = any($1::uuid[])", [dealIds]);
  return new Set(r.rows.map((x) => x.deal_id));
}
