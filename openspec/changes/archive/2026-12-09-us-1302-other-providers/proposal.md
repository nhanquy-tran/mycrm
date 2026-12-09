Story: US-1302
Feature: F-13
Implements #14
Depends on: #12, #13
Touches: ai-router, packages/ai, .env.example

# OpenAI-compatible and Ollama providers with a guarded fetch

## Why

US-1302: an owner wants their own key or a local model as an option, to control where data goes. ADR-0007 names any OpenAI-compatible endpoint (OpenAI, Mistral, OpenRouter) and Ollama next to Anthropic. This change delivers the providers and the network guard they call through; the stored workspace setting, the resolver and the admin routes are #32 (`us-1302-provider-settings`), split on the architect review of PR #23.

## What changes

- `packages/ai/src/providers/openai-compatible.ts`: `createOpenAiCompatibleProvider({ baseUrl, apiKey?, models, fetch })` against `POST {baseUrl}/chat/completions`. Ollama is the same provider with the preset base URL `http://localhost:11434/v1`, no key and id `ollama`.
- `packages/ai/src/providers/endpoint.ts`: the endpoint check `checkEndpoint` (`https` only, no userinfo, every address public) and `createGuardedFetch`, the fetch the OpenAI-compatible provider uses. It applies the same address rule to an IP-literal host directly and to every address the connection's DNS lookup returns (no rebinding gap). `AI_ALLOW_PRIVATE_ENDPOINTS=true` lifts both rules (self-hosting with a local Ollama).

## Out of scope

- The `ai_provider_settings` table, the encrypted key, the resolver and the admin routes: #32 (`us-1302-provider-settings`).
- The web settings form.
- Ollama's native `/api/chat` endpoint; embeddings; streaming.
- Prices for non-Anthropic models (their cost is `null` and does not count toward the cap, #15).
- Microsoft or other hosted Claude endpoints.

## Impact

- New: `packages/ai/src/providers/openai-compatible.ts`, `packages/ai/src/providers/endpoint.ts` and their tests.
- Changed: `packages/ai/src/providers/index.ts` (exports), `.env.example` (`AI_ALLOW_PRIVATE_ENDPOINTS`).
- No migration, no route, no new stored data.
