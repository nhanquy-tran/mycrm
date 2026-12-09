import type { Tier, Usage } from "../router/index.ts";

export interface Rates { input: number; output: number; cacheWrite: number; cacheRead: number }
export interface ModelPrice extends Rates {
  longPrompt?: Rates & { thresholdTokens: number };
}
export type PriceTable = Record<string, ModelPrice>;

// USD per million tokens (5-minute cache writes). Checked against
// https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-09.
export const ANTHROPIC_PRICES: PriceTable = {
  "claude-haiku-5-5": {
    input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01,
    longPrompt: { thresholdTokens: 100_000, input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 },
  },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
};

const TIER_MODEL: Record<Tier, string> = {
  small: "claude-haiku-5-5",
  mid: "claude-sonnet-5-5",
  large: "claude-opus-5-5",
};

export function modelForTier(tier: Tier): string {
  return TIER_MODEL[tier];
}

/** Micro-dollars (USD per million tokens equals micro-dollars per token), rounded up once. */
export function priceCall(table: PriceTable, model: string, tier: Tier, usage: Usage): number {
  const price = table[model] ?? table[modelForTier(tier)];
  if (!price) throw new Error(`no price for ${model}`);
  const promptTokens = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const long = price.longPrompt;
  const r: Rates = long && promptTokens > long.thresholdTokens ? long : price;
  const total =
    usage.inputTokens * r.input +
    usage.outputTokens * r.output +
    usage.cacheWriteTokens * r.cacheWrite +
    usage.cacheReadTokens * r.cacheRead;
  // Round away binary floating-point noise (e.g. 180.00000000000003) before rounding up.
  return Math.ceil(Math.round(total * 1e6) / 1e6);
}
