import type pg from "pg";
import { MemoryError } from "./store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Current = { id: string; predicate: string; source: "person" | "ai"; valid_from: Date; recorded_at: Date };

// older first by (valid_from, recorded_at, id)
const olderFirst = (a: Current, b: Current): number =>
  a.valid_from.getTime() - b.valid_from.getTime() ||
  a.recorded_at.getTime() - b.recorded_at.getTime() ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// runs in the caller's transaction (tenant and actor set); the row locks on both contacts guard against concurrent writers
export async function moveContactFactsInTx(
  client: pg.PoolClient,
  fromId: string,
  toId: string,
): Promise<{ moved: number; retired: number }> {
  if (!UUID.test(fromId) || !UUID.test(toId) || fromId === toId) throw new MemoryError("invalid_fact");
  const locked = await client.query("select id from contacts where id = any($1::uuid[]) order by id for update", [[fromId, toId]]);
  if (locked.rowCount !== 2) throw new MemoryError("subject_not_found");

  const currents = (
    await client.query<Current & { subject_id: string }>(
      `select id, subject_id, predicate, source, valid_from, recorded_at from facts
       where subject_type = 'contacts' and subject_id = any($1::uuid[]) and retired_at is null`,
      [[fromId, toId]],
    )
  ).rows;
  const kept = new Map(currents.filter((f) => f.subject_id === toId).map((f) => [f.predicate, f]));

  let retired = 0;
  for (const p of currents.filter((f) => f.subject_id === fromId && f.source === "person")) {
    const f = kept.get(p.predicate);
    if (!f) continue;
    const [loser, winner] = f.source === "ai" ? [f, p] : olderFirst(p, f) <= 0 ? [p, f] : [f, p];
    const res = await client.query(
      `update facts set valid_to = greatest($2::timestamptz, $3::timestamptz), retired_at = now()
       where id = $1 and retired_at is null`,
      [loser.id, loser.valid_from, winner.valid_from],
    );
    retired += res.rowCount ?? 0;
  }

  const moved = await client.query(
    "update facts set subject_id = $2 where subject_type = 'contacts' and subject_id = $1 and source = 'person'",
    [fromId, toId],
  );
  return { moved: moved.rowCount ?? 0, retired };
}
