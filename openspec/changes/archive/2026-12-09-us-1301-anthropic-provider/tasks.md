# Tasks

## 1. Tests first (each test title starts with its requirement ID; stub fetch with recorded bodies, never the network)

- [ ] 1.1 `packages/ai/src/providers/fixtures/`: recorded Messages API bodies (success with cache usage, Sonnet usage, long Haiku usage, thinking plus text blocks, refusal, max_tokens, 401, 429).
- [ ] 1.2 `packages/ai/src/providers/anthropic.test.ts`: AIR-10 (tiers and effort), AIR-11 (headers and body), AIR-12 (cache_control and cache usage), AIR-14 (coded errors, timeout), AIR-15 (text blocks only), AIR-16 (missing key, key never leaks).
- [ ] 1.3 `packages/ai/src/providers/prices.test.ts`: AIR-13 (cost from an injected test price table with cache tokens; long-prompt rates; rounding up; unknown model priced as the tier's model; shipped `ANTHROPIC_PRICES` covers every tier with positive rates). No test asserts a real-world price.
- [ ] 1.4 `packages/ai/src/providers/anthropic-router.test.ts`: AIR-17 (router end to end with the stub fetch).

## 2. Provider (`packages/ai/src/providers/`)

- [ ] 2.1 Verify every rate against the live Anthropic pricing page (https://platform.claude.com/docs/en/about-claude/pricing) before building; write the check date in a comment above the table.
- [ ] 2.2 `prices.ts`: `ANTHROPIC_PRICES` (the only place prices live) and `priceCall(table, model, tier, usage)` in micro-dollars, rounded up.
- [ ] 2.3 `anthropic.ts`: `createAnthropicProvider` with injected fetch, effort per tier, cache_control, usage mapping, coded errors, timeout, optional `prices` (default `ANTHROPIC_PRICES`).
- [ ] 2.4 `index.ts` for the capability; export from `packages/ai/src/index.ts`.

## 3. Finish

- [ ] 3.1 Confirm `ANTHROPIC_API_KEY` is listed in `.env.example` (name only; it already is).
- [ ] 3.2 Run `npm run check` and fix all failures.
