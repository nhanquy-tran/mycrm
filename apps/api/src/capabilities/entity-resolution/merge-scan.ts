import type pg from "pg";
import { recordsReader } from "../records";
import { scoreContactPair } from "./merge-score";

const PAGE = 500;

// Scores candidate pairs one page at a time and stores new ones; existing rows (any status) are left alone.
export async function suggestMerges(client: pg.PoolClient): Promise<number> {
  const reader = recordsReader(client);
  let cursor: [string, string] | null = null;
  let created = 0;
  for (;;) {
    const pairs = await reader.duplicatePairs(cursor, PAGE);
    const found = pairs.flatMap((p) => {
      const s = scoreContactPair(p.a, p.b);
      return s ? [{ a: p.a.id, b: p.b.id, ...s }] : [];
    });
    if (found.length > 0) {
      const r = await client.query(
        `insert into merge_suggestions (workspace_id, contact_a, contact_b, score, reason)
         select nullif(current_setting('app.workspace_id', true), '')::uuid, a, b, score, reason
         from unnest($1::uuid[], $2::uuid[], $3::int[], $4::text[]) as t(a, b, score, reason)
         on conflict (workspace_id, contact_a, contact_b) do nothing`,
        [found.map((f) => f.a), found.map((f) => f.b), found.map((f) => f.score), found.map((f) => f.reason)],
      );
      created += r.rowCount ?? 0;
    }
    const last = pairs[pairs.length - 1];
    if (pairs.length < PAGE || !last) return created;
    cursor = [last.a.id, last.b.id];
  }
}
