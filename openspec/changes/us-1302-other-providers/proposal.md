Story: US-1302
Feature: F-13
Implements #14
Depends on: #12, #13, #15, #2, #7, #17
Touches: ai-router, packages/ai, packages/db/migrations, apps/api/src/capabilities/ai-settings, apps/api/src/app.ts, packages/shared/src/index.ts, .env.example

# OpenAI-compatible and Ollama providers; the workspace's own key

## Why

US-1302: an owner wants their own key or a local model as an option, to control where data goes. ADR-0007 names any OpenAI-compatible endpoint (OpenAI, Mistral, OpenRouter) and Ollama next to Anthropic.

## What changes

- `packages/ai/src/providers/openai-compatible.ts`: `createOpenAiCompatibleProvider({ baseUrl, apiKey?, models, fetch })` against `POST {baseUrl}/chat/completions`. Ollama is the same provider with the preset base URL `http://localhost:11434/v1`, no key and id `ollama`.
- Migration `NNNN_ai_provider_settings.sql`: table `ai_provider_settings` (owner: providers), one row per workspace: provider kind, base URL, a model per tier, and the API key encrypted at rest (AES-256-GCM, key from `TOKEN_ENCRYPTION_KEY`, helper from #17, bound to the workspace id).
- `resolveWorkspaceProvider`: the router's provider resolver. No row means the platform Anthropic provider (#13); a row means that workspace's provider. A row that cannot be used (key cannot be decrypted, endpoint refused) is an error, never a silent fallback to another provider.
- Endpoint check: `https` only and no private, loopback, link-local or other non-public address, checked at save time and again inside the connection's DNS lookup (no rebinding gap), unless `AI_ALLOW_PRIVATE_ENDPOINTS=true` (self-hosting with a local Ollama).
- API (`apps/api/src/capabilities/ai-settings/`), admins only: `GET`, `PUT` and `DELETE /api/settings/ai-provider`. The key is write-only.

## Out of scope

- The web settings form: follow-up item once the web shell (#5) has a settings page. This change exposes the API only.
- Ollama's native `/api/chat` endpoint; embeddings; streaming.
- Prices for non-Anthropic models (their cost is recorded as unknown and does not count toward the cap, #15).
- Per-task provider choice; key rotation of `TOKEN_ENCRYPTION_KEY`.
- Microsoft or other hosted Claude endpoints.

## Impact

- New: `packages/db/migrations/NNNN_ai_provider_settings.sql`, `packages/ai/src/providers/openai-compatible.ts`, `packages/ai/src/providers/settings.ts`, `apps/api/src/capabilities/ai-settings/`.
- Changed: `packages/ai/src/index.ts`, `apps/api/src/app.ts` (mount routes), `.env.example` (`AI_ALLOW_PRIVATE_ENDPOINTS`; `TOKEN_ENCRYPTION_KEY` from #17).
