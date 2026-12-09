export type TaskScores = Record<string, { precision: number; recall: number }>;
export type ThresholdResult = { ok: boolean; failures: string[] };

export async function checkThresholds(scores: TaskScores, file: string): Promise<ThresholdResult> {
  void [scores, file];
  throw new Error("not implemented");
}
