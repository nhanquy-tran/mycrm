Story: US-1301
Feature: F-13
Implements #13
Depends on: #12
Touches: ai-router, packages/ai

# Anthropic provider with small, mid and large tiers and prompt caching

## Why

US-1301 wants a small model for classify and extract and a larger one for synthesis, so AI stays cheap. ADR-0007 names Claude Haiku 5.5 and Sonnet 5.5 as the defaults with prompt caching on. This change gives the router (#12) its first real provider.

## What changes

- `packages/ai/src/providers/anthropic.ts`: `createAnthropicProvider({ apiKey, fetch, baseUrl?, timeoutMs? })` implementing the router's provider port with plain `fetch` against the Messages API (`POST /v1/messages`).
- Tiers: `small` = `claude-haiku-5-5`, `mid` = `claude-sonnet-5-5`, `large` = `claude-opus-5-5`.
- Prompt caching: the task's fixed system prompt is sent as one text block with `cache_control: { type: "ephemeral" }`; cache read and write tokens are reported to the router.
- The provider prices its own calls (integer micro-dollars, including cache reads and writes) from one price table in `packages/ai/src/providers/prices.ts`. The figures are checked against the live Anthropic pricing page at build time; specs and tests never hard-code real prices.
- Fail closed: a non-2xx answer, a refusal, a `max_tokens` stop, a timeout or a malformed body is a provider error; the API key never appears in an error.
- `packages/ai/src/index.ts` exports the factory (one `export *` line). The platform router composition (#15, `packages/ai/src/platform.ts`) builds it from `ANTHROPIC_API_KEY` (already in `.env.example`); this change does not wire the API or worker.

## Out of scope

- The official Anthropic TypeScript SDK (see design Alternatives).
- Streaming, tool use, structured-output mode, Message Batches for backfills (later item), refusal fallbacks to another model.
- Retries: the provider makes one attempt; callers (jobs) retry.
- Per-workspace keys and other providers (#14); cost cap (#15); egress log (#16).

## Impact

- New: `packages/ai/src/providers/` (anthropic.ts, prices.ts, index.ts, tests, recorded response fixtures).
- Changed: `packages/ai/src/index.ts` (export).
- No migration; no new environment variable; no new dependency.
