import type pg from "pg";

/** Which of the subject ids have a memory fact (retired ones too). Read-only; runs in the caller's workspace. */
export async function recordsWithFacts(client: Pick<pg.PoolClient, "query">, subjectType: string, subjectIds: string[]): Promise<Set<string>> {
  if (subjectIds.length === 0) return new Set();
  const r = await client.query<{ subject_id: string }>("select distinct subject_id from facts where subject_type = $1 and subject_id = any($2::uuid[])", [subjectType, subjectIds]);
  return new Set(r.rows.map((x) => x.subject_id));
}
