import { fixtureKey } from "./fake-provider.ts";
import type { BudgetGate, CallOutcome, CallRecorder, CallStart, Fixture, TaskSpec, Tier } from "./types.ts";

export const allowAll: BudgetGate = {
  check: (_ws, task) => Promise.resolve({ allow: true, tier: task.tier }),
};

export function memoryRecorder(opts: { failStart?: boolean; failFinish?: boolean } = {}) {
  const starts: CallStart[] = [];
  const finishes: { call: CallStart; outcome: CallOutcome }[] = [];
  const recorder: CallRecorder = {
    start: (call) => {
      if (opts.failStart) return Promise.reject(new Error("start down"));
      starts.push(call);
      return Promise.resolve();
    },
    finish: (call, outcome) => {
      if (opts.failFinish) return Promise.reject(new Error("finish down"));
      finishes.push({ call, outcome });
      return Promise.resolve();
    },
  };
  return { recorder, starts, finishes };
}

const MODELS: Record<Tier, string> = { small: "fake-small", mid: "fake-mid", large: "fake-large" };

// The router sends exactly `<data>${render(input)}</data>` as the user message.
export function fixtureFor<I>(task: TaskSpec<I, unknown>, tier: Tier, input: I, text: string): Fixture {
  const user = `<data>${task.render(input)}</data>`;
  return {
    key: fixtureKey({ task: task.name, model: MODELS[tier], system: task.system, user }),
    text,
    usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
  };
}
