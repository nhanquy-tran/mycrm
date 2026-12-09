# Tasks

## 1. Tests first (each test title starts with its requirement ID; stub fetch and stub DNS lookup, never the network)

- [ ] 1.1 `packages/ai/src/providers/openai-compatible.test.ts`: AIR-20 (request and response mapping), AIR-21 (length, content filter, 500, timeout), AIR-22 (Ollama preset without authorization).
- [ ] 1.2 `packages/ai/src/providers/endpoint.test.ts`: AIR-25 (http, loopback, private, CGNAT, link-local, metadata and IPv4-mapped addresses refused; allowed with the flag; the guarded fetch refuses a host that re-resolves to a private address, with a stub lookup).
- [ ] 1.3 `packages/ai/src/providers/settings.db.test.ts` (real Postgres, as the app role `mycrm_app`): AIR-23 (ciphertext only, copied ciphertext fails), AIR-24 (platform vs own provider; undecryptable key fails closed with no request), AIR-27 (isolation, unset workspace sees nothing, insert with another id fails `42501`).
- [ ] 1.4 `apps/api/src/capabilities/ai-settings/routes.test.ts`: AIR-23 (GET hides the key), AIR-25 (PUT refuses endpoints with 400), AIR-26 (member 403, admin DELETE 204).

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_ai_provider_settings.sql` (`NNNN` = the next free number on main at build time): table with `-- owner: providers` on the line before `create table`, checks, enable and force RLS, four policies, grants to the app role.

## 3. Providers (`packages/ai/src/providers/`)

- [ ] 3.1 `openai-compatible.ts`: `createOpenAiCompatibleProvider` and the Ollama preset.
- [ ] 3.2 `endpoint.ts`: URL and address check with `AI_ALLOW_PRIVATE_ENDPOINTS`, and `createGuardedFetch` (check inside the connection lookup, no redirects, 1 MB body limit) used by the OpenAI-compatible provider.
- [ ] 3.3 `settings.ts`: save, read, delete and `resolveWorkspaceProvider` through `inWorkspace`, using the #17 secret helper from `@mycrm/shared/secrets` with associated data `ai-provider-key:<workspace_id>`.
- [ ] 3.4 Export from `packages/ai/src/index.ts`.

## 4. API (`apps/api/src/capabilities/ai-settings/`)

- [ ] 4.1 `GET`, `PUT`, `DELETE /api/settings/ai-provider` behind the #7 admin check; types `AiProviderSettingView` and `AiProviderSettingInput` in `packages/shared/src/`; mount in `apps/api/src/app.ts`.
- [ ] 4.2 `packages/ai/src/platform.ts` (#15): change the one resolver line to `createWorkspaceResolver(...)`.

## 5. Finish

- [ ] 5.1 `.env.example`: add `AI_ALLOW_PRIVATE_ENDPOINTS=` (name only); confirm `TOKEN_ENCRYPTION_KEY=` is present (added by #17).
- [ ] 5.2 Run `npm run check` and fix all failures.
