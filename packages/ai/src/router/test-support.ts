import type { BudgetGate, CallOutcome, CallRecorder, CallStart } from "./types.ts";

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
