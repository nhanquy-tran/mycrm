import type pg from "pg";
import type { ActionClass, ProposalStatus } from "@mycrm/shared";
import { admit } from "./admit";
import { handlerFor, StaleProposalError, toStored } from "./proposals";

export type Outcome =
  | { outcome: "done" | "rejected" | "not_found" | "not_pending" | "refused" | "unavailable" | "no_handler" | "failed" }
  | { outcome: "stale"; reason: string };

type Locked = { id: string; workspace_id: string; action_class: ActionClass; payload: Record<string, unknown>; status: ProposalStatus };

const DECIDE = `update proposals set status = $2, decided_by = $3, decided_at = now(), reject_reason = $4
                where id = $1 and status = 'pending'`;

export async function decide(
  client: pg.PoolClient,
  userId: string,
  id: string,
  mode: "approve" | "reject",
): Promise<Outcome> {
  const locked = (
    await client.query<Locked>(
      "select id, workspace_id, action_class, payload, status from proposals where id = $1 for update",
      [id],
    )
  ).rows[0];
  if (!locked) return { outcome: "not_found" };
  if (locked.status !== "pending") return { outcome: "not_pending" };

  if (mode === "reject") {
    await client.query(DECIDE, [id, "rejected", userId, null]);
    return { outcome: "rejected" };
  }

  const admission = await admit(client, {
    workspaceId: locked.workspace_id,
    actor: { kind: "person", id: userId },
    actionClass: locked.action_class,
  });
  if (admission.decision === "refuse") {
    return { outcome: admission.reason === "unavailable" ? "unavailable" : "refused" };
  }
  const handler = handlerFor(locked.action_class);
  if (!handler) return { outcome: "no_handler" };

  await client.query("savepoint decide_proposal");
  try {
    await client.query(DECIDE, [id, "approved", userId, null]);
    const result = (await handler(client, toStored({ ...locked, status: "approved" }))) as { inverse?: Record<string, unknown> } | undefined;
    await client.query("update proposals set status = 'done', inverse = $2::jsonb where id = $1 and status = 'approved'", [
      id,
      result?.inverse ? JSON.stringify(result.inverse) : null,
    ]);
    await client.query("release savepoint decide_proposal");
    return { outcome: "done" };
  } catch (err) {
    await client.query("rollback to savepoint decide_proposal");
    await client.query("release savepoint decide_proposal");
    if (err instanceof StaleProposalError) {
      await client.query(DECIDE, [id, "rejected", userId, err.code]);
      return { outcome: "stale", reason: err.code };
    }
    return { outcome: "failed" };
  }
}

// A batch unit: an unavailable refusal may leave the transaction aborted, so it is undone without touching
// earlier units. A thrown database error escapes and the whole request answers 503 (DEC-39).
export async function decideInSavepoint(
  client: pg.PoolClient,
  userId: string,
  id: string,
  mode: "approve" | "reject",
): Promise<Outcome> {
  await client.query("savepoint decide_unit");
  const result = await decide(client, userId, id, mode);
  if (result.outcome === "unavailable") await client.query("rollback to savepoint decide_unit");
  await client.query("release savepoint decide_unit");
  return result;
}
