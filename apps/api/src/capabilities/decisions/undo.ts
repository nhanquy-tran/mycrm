import type pg from "pg";
import type { ActionClass } from "@mycrm/shared";
import type { ProposalInput, StoredProposal } from "./proposals";

/** Thrown by an undo function when the field no longer holds the value the action wrote. */
export class UndoConflict extends Error {
  constructor() {
    super("changed_since");
    this.name = "UndoConflict";
  }
}

export type UndoFunction = (client: pg.PoolClient, proposal: StoredProposal) => Promise<void>;

export type DoneInput = ProposalInput & { inverse: Record<string, unknown> };

export function registerUndo(actionClass: ActionClass, fn: UndoFunction): void {
  void [actionClass, fn];
  throw new Error("not implemented");
}

export function recordDone(client: Pick<pg.PoolClient, "query">, input: DoneInput): Promise<StoredProposal> {
  void [client, input];
  throw new Error("not implemented");
}
