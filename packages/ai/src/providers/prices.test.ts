import { describe, expect, it } from "vitest";
import { createAnthropicProvider } from "./anthropic.ts";
import { ANTHROPIC_PRICES } from "./prices.ts";
import { fixture, messageBody, req, stubFetch, testPrices } from "./test-support.ts";

async function costOf(body: unknown, tier: "small" | "mid" | "large") {
  const { fn } = stubFetch(body);
  const p = createAnthropicProvider({ apiKey: "k", fetch: fn, prices: testPrices });
  return (await p.complete(req({ tier }))).costMicroUsd;
}

describe("AIR-13 pricing", () => {
  it("AIR-13 a call is priced from the table with cache tokens", async () => {
    // 1000x3 + 500x15 + 400x3.75 + 2000x0.30 = 3000 + 7500 + 1500 + 600 = 12600
    expect(await costOf(fixture("anthropic-sonnet-usage"), "mid")).toBe(12600);
  });

  it("AIR-13 long-prompt rates, rounding and unknown model ids", async () => {
    // (a) 1500 > 1000 so long rates: 1500x2 + 100x10 = 4000
    expect(await costOf(fixture("anthropic-haiku-long"), "small")).toBe(4000);
    // (b) 1 x 1 = 1
    expect(await costOf(messageBody("claude-haiku-5-5", { input_tokens: 1, output_tokens: 0 }), "small")).toBe(1);
    // (c) unknown dated id priced as the small model: 1000 x 1 = 1000 (1000 is not above the threshold)
    expect(
      await costOf(messageBody("claude-haiku-5-5-20990101", { input_tokens: 1000, output_tokens: 0 }), "small"),
    ).toBe(1000);
    // (d) 1 cache read token x 0.1 = 0.1 rounds up to 1
    expect(
      await costOf(messageBody("claude-haiku-5-5", { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1 }), "small"),
    ).toBe(1);
    // (e) cache tokens count toward the threshold: 1 + 1000 > 1000, long rates: 1x2 + 1000x0.2 = 202
    expect(
      await costOf(
        messageBody("claude-haiku-5-5", { input_tokens: 1, output_tokens: 0, cache_read_input_tokens: 1000 }),
        "small",
      ),
    ).toBe(202);
  });

  it("AIR-13 the shipped table covers every tier", () => {
    for (const model of ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]) {
      const price = ANTHROPIC_PRICES[model];
      expect(price, model).toBeDefined();
      for (const rate of [price?.input, price?.output, price?.cacheWrite, price?.cacheRead]) {
        expect(Number.isFinite(rate)).toBe(true);
        expect(rate).toBeGreaterThan(0);
      }
      expect(price?.output).toBeGreaterThanOrEqual(price?.input ?? Infinity);
    }
  });
});
