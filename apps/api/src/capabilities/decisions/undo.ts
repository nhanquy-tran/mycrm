import type pg from "pg";
import type { ActionClass } from "@mycrm/shared";
import { admit } from "./admit";
import { storeProposal, toStored, type ProposalInput, type StoredProposal } from "./proposals";

/** Thrown by an undo function when the field no longer holds the value the action wrote. */
export class UndoConflict extends Error {
  constructor() {
    super("changed_since");
    this.name = "UndoConflict";
  }
}

export type UndoFunction = (client: pg.PoolClient, proposal: StoredProposal) => Promise<void>;

export type DoneInput = ProposalInput & { inverse: Record<string, unknown> };

export type UndoOutcome = {
  outcome: "undone" | "not_found" | "not_undoable" | "no_undo" | "refused" | "unavailable" | "changed_since" | "failed";
};

const undos = new Map<ActionClass, UndoFunction>();

/** Registers the one undo function for an action class, at start-up; a second registration throws. */
export function registerUndo(actionClass: ActionClass, fn: UndoFunction): void {
  if (undos.has(actionClass)) throw new Error(`an undo is already registered for ${actionClass}`);
  undos.set(actionClass, fn);
}

export const hasUndo = (actionClass: ActionClass): boolean => undos.has(actionClass);

/** Records a do_and_tell action the caller already did on this client as a done proposal, once per dedupe key. */
export function recordDone(client: Pick<pg.PoolClient, "query">, input: DoneInput): Promise<StoredProposal> {
  return storeProposal(client, input, { inverse: input.inverse });
}

type Undone = { id: string; workspace_id: string; action_class: ActionClass; payload: Record<string, unknown>; status: "undone" };

export async function undoProposal(client: pg.PoolClient, userId: string, id: string): Promise<UndoOutcome> {
  await client.query("savepoint undo_proposal");
  const outcome = await run(client, userId, id);
  if (outcome.outcome !== "undone") await client.query("rollback to savepoint undo_proposal");
  await client.query("release savepoint undo_proposal");
  return outcome;
}

async function run(client: pg.PoolClient, userId: string, id: string): Promise<UndoOutcome> {
  const row = (
    await client.query<Undone>(
      `update proposals set status = 'undone', undone_by = $2, undone_at = now()
        where id = $1 and status = 'done' and inverse is not null
        returning id, workspace_id, action_class, payload, status`,
      [id, userId],
    )
  ).rows[0];
  if (!row) {
    const exists = await client.query("select 1 from proposals where id = $1", [id]);
    return { outcome: exists.rowCount ? "not_undoable" : "not_found" };
  }

  const admission = await admit(client, {
    workspaceId: row.workspace_id,
    actor: { kind: "person", id: userId },
    actionClass: row.action_class,
  });
  if (admission.decision === "refuse") return { outcome: admission.reason === "unavailable" ? "unavailable" : "refused" };

  const fn = undos.get(row.action_class);
  if (!fn) return { outcome: "no_undo" };
  try {
    await fn(client, toStored(row));
  } catch (err) {
    return { outcome: err instanceof UndoConflict ? "changed_since" : "failed" };
  }
  return { outcome: "undone" };
}
