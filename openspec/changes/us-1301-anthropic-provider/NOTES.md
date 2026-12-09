# Notes: us-1301-anthropic-provider

## Test concerns

- `packages/ai/src/providers/anthropic-router.test.ts` (AIR-17) expects `costMicroUsd: 580`, computed as `200x1 + 40x5 + 1800x0.1` (short-prompt Haiku rates from `testPrices`).
  The fixture `anthropic-success-cache.json` has 200 input + 1800 cache-read = 2000 prompt tokens, which is above the test table's `longPrompt.thresholdTokens` (1000). Per the design ("input tokens, including cache read and write tokens, exceed the threshold") and AIR-13 case (e) in `prices.test.ts`, long rates apply: `200x2 + 40x10 + 1800x0.2 = 1160`.
  The implementation returns 1160; the test's expected value (and its comment) ignores the threshold. Suggested fix: expect 1160, or lower the usage / raise the test threshold. I did not change the code to produce 580, as that would contradict AIR-13 (e).

## Summary

- `packages/ai/src/providers/prices.ts`: `ANTHROPIC_PRICES` (checked against the live pricing page on 2026-12-09: Haiku 5.5 with >100k long-prompt rates, Sonnet 5.5, Opus 5.5), `modelForTier`, `priceCall` (micro-dollars, rounded up once, float noise removed first, unknown model priced as the tier's model).
- `packages/ai/src/providers/anthropic.ts`: `createAnthropicProvider` (plain fetch, effort per tier, cached system block, usage mapping, coded `ProviderError`s, timeout, throws on empty key).
- `packages/ai/src/providers/index.ts` and an export line in `packages/ai/src/index.ts`.
- Verified: AIR-10..16 pass in `anthropic.test.ts` and `prices.test.ts`; AIR-17 fails only on the expected cost above.
- `ANTHROPIC_API_KEY` is already in `.env.example`.

## Docs to update

- None.

## Debugging

1. **AIR-17 `ai.run uses the provider and returns output`** (`anthropic-router.test.ts`)
   - Root cause: wrong arithmetic in the test. The fixture has 200 input + 1800 cache-read = 2000 prompt tokens, above `testPrices` haiku `longPrompt.thresholdTokens` (1000), so long rates apply (AIR-13: "using a model's long-prompt rates when ... the prompt exceeds their threshold"): 200x2 + 40x10 + 1800x0.2 = 1160. The test expected 580 (short rates).
   - Evidence: green.log shows expected 580, received 1160; the AIR-17 scenario fixes no cost value, only that the finish holds usage and cost.
   - Verdict: test. Change: expected `costMicroUsd` 580 -> 1160 and the comment updated. No code change.
2. **Lint: `anthropic.test.ts:38` no-non-null-assertion**
   - Root cause: `seen[0]!`.
   - Verdict: test code. Change: `const s = seen[0]; if (!s) throw new Error("no request seen");` (assertions unchanged, no rule disabled).

`npm run check` passes (typecheck, lint, 62 tests).
