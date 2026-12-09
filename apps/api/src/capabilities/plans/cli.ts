import type pg from "pg";

export type PlanSetDeps = {
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
  createPool?: (connectionString: string) => pg.Pool;
};

// Returns the process exit code: 0 done or unchanged, 1 refused or failed.
export async function runPlanSet(_argv: string[], _deps: PlanSetDeps = {}): Promise<number> {
  throw new Error("not implemented");
}
