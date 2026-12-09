import type { BudgetGate } from "../router/types.ts";
import type { InWorkspace } from "./types.ts";

export function parseDefaultCap(value: string | undefined): number {
  void value;
  throw new Error("not implemented");
}

export function createBudgetGate(opts: { inWorkspace: InWorkspace; defaultCapMicroUsd: number }): BudgetGate {
  void opts;
  throw new Error("not implemented");
}
