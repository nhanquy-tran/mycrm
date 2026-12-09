import type pg from "pg";
import type { ActionClass, ProposalSourceType, ProposalStatus } from "@mycrm/shared";

export type ProposalInput = {
  actionClass: ActionClass;
  payload: Record<string, unknown>;
  summary: string;
  sourceType: ProposalSourceType;
  sourceId: string;
  evidenceQuote: string;
  dedupeKey?: string;
};

export type StoredProposal = {
  id: string;
  workspaceId: string;
  actionClass: ActionClass;
  payload: Record<string, unknown>;
  status: ProposalStatus;
};

export type ProposalHandler = (client: pg.PoolClient, proposal: StoredProposal) => Promise<void>;

export class StaleProposalError extends Error {
  readonly code: string;
  constructor(code: string) {
    super("not implemented");
    this.code = code;
    throw new Error("not implemented");
  }
}

export async function createProposal(...args: [Pick<pg.PoolClient, "query">, ProposalInput]): Promise<StoredProposal> {
  throw new Error(`not implemented (${args.length})`);
}

export function registerHandler(...args: [ActionClass, ProposalHandler]): void {
  throw new Error(`not implemented (${args.length})`);
}
