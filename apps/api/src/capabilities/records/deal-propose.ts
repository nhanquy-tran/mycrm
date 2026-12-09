import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";

export type ProposeOptions = { report?: (line: string) => void; limit?: number };
export type ProposeFn = (pool: pg.Pool, ai: AiRouter, workspaceId: string, opts?: ProposeOptions) => Promise<void>;
export type TickOptions = {
  pool: pg.Pool;
  ai: AiRouter;
  report?: (line: string) => void;
  listWorkspaces?: () => Promise<string[]>;
  propose?: ProposeFn;
};

export const proposeDeals: ProposeFn = () => {
  throw new Error("not implemented");
};

export const runDealProposeTick: (opts: TickOptions) => Promise<void> = () => {
  throw new Error("not implemented");
};

export const createDealFromProposal: (client: pg.PoolClient, proposal: { payload: Record<string, unknown> }) => Promise<void> = () => {
  throw new Error("not implemented");
};
