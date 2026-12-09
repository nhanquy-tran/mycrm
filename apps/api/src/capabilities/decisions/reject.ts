import type pg from "pg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RejectOutcome = "rejected" | "not_found" | "not_pending";

/** The guarded pending -> rejected transition on the caller's client. No handler runs. */
export async function rejectProposal(client: Pick<pg.PoolClient, "query">, id: string, decidedBy: string): Promise<RejectOutcome> {
  if (!UUID.test(id)) return "not_found";
  const locked = (await client.query<{ status: string }>("select status from proposals where id = $1 for update", [id])).rows[0];
  if (!locked) return "not_found";
  if (locked.status !== "pending") return "not_pending";
  await client.query(
    "update proposals set status = 'rejected', decided_by = $2, decided_at = now(), reject_reason = null where id = $1 and status = 'pending'",
    [id, decidedBy],
  );
  return "rejected";
}
