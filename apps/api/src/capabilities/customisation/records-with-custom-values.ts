import type pg from "pg";

/** Which of the record ids have a custom field value. Read-only; runs in the caller's workspace. */
export async function recordsWithCustomValues(client: Pick<pg.PoolClient, "query">, recordIds: string[]): Promise<Set<string>> {
  if (recordIds.length === 0) return new Set();
  const r = await client.query<{ record_id: string }>("select distinct record_id from custom_field_values where record_id = any($1::uuid[])", [recordIds]);
  return new Set(r.rows.map((x) => x.record_id));
}
