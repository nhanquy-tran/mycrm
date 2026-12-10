import type pg from "pg";

/** For each record id, the fields (view names such as `firstName`) a person has ever edited. Read-only; runs in the caller's workspace. */
export async function personEditedFields(
  client: Pick<pg.PoolClient, "query">,
  recordTable: string,
  recordIds: string[],
): Promise<Map<string, Set<string>>> {
  const edited = new Map<string, Set<string>>();
  if (recordIds.length === 0) return edited;
  const r = await client.query<{ record_id: string; field: string }>(
    "select distinct record_id, field from person_edits where record_table = $1 and record_id = any($2::uuid[])",
    [recordTable, recordIds],
  );
  for (const row of r.rows) {
    const set = edited.get(row.record_id) ?? new Set<string>();
    set.add(row.field);
    edited.set(row.record_id, set);
  }
  return edited;
}
