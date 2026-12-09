export type AiUsageState = "normal" | "step_down" | "stopped";

export type AiUsageView = {
  month: string;
  spentUsd: number;
  capUsd: number;
  percent: number;
  state: AiUsageState;
};

export type AiBudgetInput = { monthlyCapUsd: number };
