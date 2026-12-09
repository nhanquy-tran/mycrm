import type { Tier, Usage } from "../router/index.ts";

export interface Rates { input: number; output: number; cacheWrite: number; cacheRead: number }
export interface ModelPrice extends Rates {
  longPrompt?: Rates & { thresholdTokens: number };
}
export type PriceTable = Record<string, ModelPrice>;

export const ANTHROPIC_PRICES: PriceTable = {};

export function priceCall(_table: PriceTable, _model: string, _tier: Tier, _usage: Usage): number {
  throw new Error("not implemented");
}
