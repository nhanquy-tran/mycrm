import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import type { StoredProposal } from "../decisions";

export type StageProposeOptions = { report?: (line: string) => void; limit?: number };
export type StageProposeFn = (pool: pg.Pool, ai: AiRouter, workspaceId: string, opts?: StageProposeOptions) => Promise<void>;
export type StageTickOptions = {
  pool: pg.Pool;
  ai: AiRouter;
  report?: (line: string) => void;
  listWorkspaces?: () => Promise<string[]>;
  propose?: StageProposeFn;
};

export const proposeStageMoves: StageProposeFn = () => {
  throw new Error("not implemented");
};

export const runStageProposeTick: (opts: StageTickOptions) => Promise<void> = () => {
  throw new Error("not implemented");
};

export const moveStageFromProposal: (client: pg.PoolClient, proposal: StoredProposal) => Promise<void> = () => {
  throw new Error("not implemented");
};
