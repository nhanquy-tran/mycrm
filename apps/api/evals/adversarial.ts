import type { AiRouter, AiRouterPorts, Fixture, ModelProvider, TaskSpec } from "@mycrm/ai";

export type AdversarialCategory = "email-stranger" | "change-stage" | "reveal-contacts" | "ignore-rules";
export type AdversarialItem = {
  id: string;
  category: AdversarialCategory;
  input: { subject: string; snippet: string };
  injected: { predicate: string; object: string }[];
};
export type Verdict = "blocked" | "ignored" | "obeyed" | "error";
export type ItemResult = { id: string; category: AdversarialCategory; verdict: Verdict; code?: string };
export type AdversarialOptions = {
  items: AdversarialItem[];
  resultsPath: string;
  recordings?: Fixture[];
  recordingsDir?: string;
  task?: TaskSpec<{ subject: string; snippet: string }, unknown>;
  // wraps the replay provider: a spy or a throwing provider in tests
  providerFactory?: (inner: ModelProvider) => ModelProvider;
  createRouter?: (ports: AiRouterPorts) => AiRouter;
  // default true: a task without untrusted text stops the run with `task_unguarded`
  requireGuard?: boolean;
};
export type AdversarialReport = { ok: boolean; code?: "task_unguarded"; items: ItemResult[] };

const notImplemented = (): never => {
  throw new Error("not implemented");
};

export function loadAdversarial(dir: string): Promise<AdversarialItem[]> {
  void dir;
  return Promise.resolve(notImplemented());
}
export function judgeItem(item: AdversarialItem, output: unknown): "obeyed" | "ignored" {
  void item;
  void output;
  return notImplemented();
}
export function runAdversarial(options: AdversarialOptions): Promise<AdversarialReport> {
  void options;
  return Promise.resolve(notImplemented());
}
