# Design: Anthropic provider

## Decisions a builder could get wrong

- **Capability folder** `packages/ai/src/providers/` imports router types only from `packages/ai/src/router/index.ts`. The router never imports providers. The factory takes `fetch` as a parameter (default `globalThis.fetch` only in the package index wiring), so every test passes a stub and no test reaches the network.
- **Request** (one per call):

```
POST {baseUrl ?? "https://api.anthropic.com"}/v1/messages
x-api-key: <apiKey>
anthropic-version: 2023-06-01
content-type: application/json
{
  "model": "<modelFor(tier)>",
  "max_tokens": <maxOutputTokens>,
  "system": [{ "type": "text", "text": "<task system prompt>", "cache_control": { "type": "ephemeral" } }],
  "messages": [{ "role": "user", "content": "<data>...</data>" }],
  "output_config": { "effort": "<low | medium | high>" }
}
```

  Effort by tier: `small` low, `mid` medium, `large` high. Do not send `thinking`, `temperature`, `top_p`, `top_k` or an assistant prefill: on these 5.5 models a disabled-thinking setting, a thinking budget, sampling parameters and prefills are rejected with a 400.
- **Caching.** The system prompt is fixed per task (#12), so the cached prefix is stable across calls of one task. A system prompt shorter than the model's minimum cacheable length is simply not cached; that is not an error. Never put timestamps, ids or input into the system block.
- **Response.** Read `stop_reason`, `content`, `model` and `usage`. Output text = the `text` blocks joined in order; `thinking` blocks are ignored. `stop_reason` other than `end_turn` (for example `refusal`, `max_tokens`, `pause_turn`) is a provider error: no partial text goes back to the router. Usage maps `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens` (missing fields count as 0).
- **Prices live in one table, never in specs or tests.** `packages/ai/src/providers/prices.ts` exports `ANTHROPIC_PRICES`: per model id, USD per million tokens for input, output, cache write (5 min) and cache read, plus an optional long-prompt row (a token threshold and a second set of four rates, used when the prompt's input tokens, including cache read and write tokens, exceed the threshold; Haiku has one). No other file holds a price. The values are filled in by the builder from the live Anthropic pricing page (https://platform.claude.com/docs/en/about-claude/pricing) on the day of the build, with that date in a comment above the table; this design deliberately does not list them, because figures copied into a spec go stale and nobody re-checks them.
- **Cost function** `priceCall(table, model, tier, usage)`: sum over the four token kinds of tokens x rate, in micro-dollars, rounded up once to a whole micro-dollar at the end. A model id the table does not know (for example a dated id the API echoes back) is priced as the tier's model, never as free. `createAnthropicProvider` takes an optional `prices` (default `ANTHROPIC_PRICES`), so tests price against a small test table with round numbers and never assert real-world prices.
- **Table sanity test.** A test checks that `ANTHROPIC_PRICES` has an entry for each tier's model, every rate is a finite number above 0, and output is at least input for each model; it does not check the figures themselves.
- **Errors.** Every failure throws `ProviderError` with a code (`http_<status>`, `refusal`, `max_tokens`, `timeout`, `bad_response`) and no request or response text; the router turns it into `provider_error` (#12). The API key is never put in a message, log line or thrown error. Timeout default 60 s with `AbortSignal.any([callerSignal, AbortSignal.timeout(ms)])`.
- **Startup.** An empty or missing key makes `createAnthropicProvider` throw, so the API or worker fails to start instead of running without a provider.

## Data model

None. No table, no migration, nothing stored.

## Access

- Read: None (no stored data).
- Write: None.
- Filter: None.
- Volume: None.
- Access columns: None.

## Contracts

- Export from `@mycrm/ai`: `createAnthropicProvider`, and `ProviderError` so callers can tell error codes apart. It satisfies the router's provider port (#12): `id` `anthropic`, `host` `api.anthropic.com`, `modelFor`, `complete`.
- External contract: Anthropic Messages API, `anthropic-version: 2023-06-01`. Recorded response bodies in `packages/ai/src/providers/fixtures/anthropic-*.json` (success with cache usage, refusal, max_tokens, 429) are the test's copy of that contract.
- No HTTP route, no shared type.

## Failure modes

- Network error, DNS failure or abort: `timeout` or `http_0`, provider error, no output.
- 401 or 403 (bad key): provider error; the key is not logged.
- 429, 500, 529: provider error; no retry in the provider (jobs retry with their own backoff).
- 200 with a refusal or a `max_tokens` stop: provider error; partial text discarded.
- 200 with a body that is not the expected shape: `bad_response`.

## Alternatives

- Official SDK `@anthropic-ai/sdk`: typed errors, built-in retries and request types, and Anthropic's own guidance prefers it for TypeScript. Not chosen for this change because one non-streaming endpoint is about 120 lines with `fetch`, the router needs exactly one attempt per call (built-in retries would make one egress row cover several sends), and the project rule is no new dependency without need. If streaming, batches or tool use arrive, switching to the SDK inside `packages/ai` is allowed by ADR-0007 and needs no other change.
- Auto-caching with a top-level `cache_control`: equally valid, but an explicit breakpoint on the system block makes the cached part obvious and keeps the user message out of the cache.

## ADR impact

- Follows ADR-0007 (Haiku for classify and extract, Sonnet for synthesis, prompt caching on, provider only inside `packages/ai`).
- No new or changed ADR.
