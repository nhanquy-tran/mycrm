import type pg from "pg";

/** Which of the record ids have AI field evidence. Read-only; runs in the caller's workspace. */
export async function recordsWithEvidence(client: Pick<pg.PoolClient, "query">, recordTable: string, recordIds: string[]): Promise<Set<string>> {
  if (recordIds.length === 0) return new Set();
  const r = await client.query<{ record_id: string }>("select distinct record_id from field_values where record_table = $1 and record_id = any($2::uuid[])", [recordTable, recordIds]);
  return new Set(r.rows.map((x) => x.record_id));
}
