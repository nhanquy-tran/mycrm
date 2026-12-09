Story: US-1302
Feature: F-13
Implements #32
Depends on: #14, #15, #17, #10, #7
Touches: ai-router, packages/ai, packages/db/migrations, apps/api/src/capabilities/ai-settings, apps/api/src/app.ts, apps/api/src/main.ts, packages/shared/src/index.ts

# Workspace AI provider settings: encrypted key store, resolver and admin routes

## Why

US-1302: an owner wants their own key or a local model as an option, to control where data goes. #14 delivers the OpenAI-compatible and Ollama providers and the guarded fetch; this change lets a workspace choose one, stores its key safely and makes the router use that choice. Split from #14 on the architect review of PR #23.

## What changes

- Migration `NNNN_ai_provider_settings.sql`: table `ai_provider_settings` (owner: providers), one row per workspace: provider kind, base URL, a model per tier, and the API key encrypted at rest (ADR-0009, helper from #17, bound to the workspace id). Forced RLS and the ADR-0010 audit trigger.
- `packages/ai/src/providers/settings.ts`: save, read and delete for the setting, and `createWorkspaceResolver`, the router's provider resolver. No row means the platform Anthropic provider (#13); a row means that workspace's provider. A row that cannot be used (key cannot be decrypted, endpoint refused) is an error, never a silent fallback to another provider.
- Saving checks the base URL with #14's endpoint check; calls go through #14's guarded fetch.
- API (`apps/api/src/capabilities/ai-settings/`), admins only: `GET`, `PUT` and `DELETE /api/settings/ai-provider`. The key is write-only. Wired into the running API in `apps/api/src/main.ts`.

## Out of scope

- The providers, the endpoint check and the guarded fetch (#14).
- The web settings form: follow-up item once the web shell (#5) has a settings page. This change exposes the API only.
- Per-task provider choice; key rotation of `TOKEN_ENCRYPTION_KEY`.

## Impact

- New: `packages/db/migrations/NNNN_ai_provider_settings.sql`, `packages/ai/src/providers/settings.ts`, `apps/api/src/capabilities/ai-settings/`, `packages/shared/src/ai-settings.ts`.
- Changed: `packages/ai/src/providers/index.ts` (exports), `packages/ai/src/platform.ts` (one resolver line, file created by #15), `apps/api/src/app.ts` (one deps key and one mount line), `apps/api/src/main.ts` (one deps line), `packages/shared/src/index.ts` (one export line).
