import type { GoldenFact } from "./golden";

export type FactScore = { truePositives: number; precision: number; recall: number };

const norm = (f: GoldenFact): string => `${f.predicate.trim().toLowerCase()}\u0000${f.object.trim().toLowerCase()}`;

export function scoreFacts(expected: GoldenFact[], predicted: GoldenFact[]): FactScore {
  const open = new Map<string, number>();
  for (const f of expected) open.set(norm(f), (open.get(norm(f)) ?? 0) + 1);
  let truePositives = 0;
  for (const f of predicted) {
    const left = open.get(norm(f)) ?? 0;
    if (left > 0) {
      open.set(norm(f), left - 1);
      truePositives += 1;
    }
  }
  return {
    truePositives,
    precision: predicted.length === 0 ? 1 : truePositives / predicted.length,
    recall: expected.length === 0 ? 1 : truePositives / expected.length,
  };
}
