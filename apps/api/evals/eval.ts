import type { AiRouter, AiRouterPorts, Fixture, ModelProvider, TaskSpec } from "@mycrm/ai";
import type { GoldenCase } from "./golden";
import type { TaskScores } from "./thresholds";

export type EvalOptions = {
  mode: "replay" | "live" | "record";
  cases: GoldenCase[];
  resultsPath: string;
  recordings?: Fixture[];
  recordingsDir?: string;
  task?: TaskSpec<{ subject: string; snippet: string }, unknown>;
  runs?: number;
  apiKey?: string;
  providerFactory?: (apiKey: string) => ModelProvider;
  createRouter?: (ports: AiRouterPorts) => AiRouter;
};
export type EvalOutcome = { id: string; passed: boolean; code?: string; key?: string };
export type EvalResults = { cases: { suite: string; id: string; tags: string[]; runs: boolean[] }[] };
export type EvalReport = { ok: boolean; results: EvalResults; scores: TaskScores; outcomes: EvalOutcome[] };

export async function runEval(options: EvalOptions): Promise<EvalReport> {
  void options;
  throw new Error("not implemented");
}
