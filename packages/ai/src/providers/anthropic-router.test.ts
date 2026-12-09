import { describe, expect, it } from "vitest";
import { createAiRouter } from "../router/index.ts";
import { allowAll, memoryRecorder } from "../router/test-support.ts";
import { classifyThread } from "../router/test-tasks.ts";
import { createAnthropicProvider } from "./anthropic.ts";
import { fixture, stubFetch, testPrices } from "./test-support.ts";

describe("AIR-17 router end to end", () => {
  it("AIR-17 ai.run uses the provider and returns output", async () => {
    const { fn } = stubFetch(fixture("anthropic-success-cache"));
    const provider = createAnthropicProvider({ apiKey: "k", fetch: fn, prices: testPrices });
    const rec = memoryRecorder();
    const ai = createAiRouter({
      resolveProvider: () => Promise.resolve(provider),
      budgetGate: allowAll,
      recorders: [rec.recorder],
    });
    const result = await ai.run(classifyThread, { subject: "Quote" }, { workspaceId: "ws-a" });
    expect(result).toMatchObject({
      ok: true,
      output: { label: "deal", confidence: 0.9 },
      provider: "anthropic",
      model: "claude-haiku-5-5",
    });
    // 2000 prompt tokens exceed the 1000 threshold, so long rates: 200x2 + 40x10 + 1800x0.2 = 1160
    expect(rec.finishes[0]?.outcome).toMatchObject({
      result: "ok",
      usage: { inputTokens: 200, outputTokens: 40, cacheReadTokens: 1800, cacheWriteTokens: 0 },
      costMicroUsd: 1160,
    });
  });
});
