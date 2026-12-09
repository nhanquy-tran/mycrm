import type { GoldenFact } from "./golden";

export type FactScore = { truePositives: number; precision: number; recall: number };

export function scoreFacts(expected: GoldenFact[], predicted: GoldenFact[]): FactScore {
  void [expected, predicted];
  throw new Error("not implemented");
}
