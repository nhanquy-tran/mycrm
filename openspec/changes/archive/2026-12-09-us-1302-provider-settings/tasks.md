# Tasks

## 1. Tests first (each test title is its scenario title; stub fetch and stub DNS lookup, never the network)

- [x] 1.1 `packages/ai/src/providers/settings.db.test.ts` (real Postgres, as the app role `mycrm_app`): AIR-23 (ciphertext only, copied ciphertext fails), AIR-24 (platform vs own provider; undecryptable key fails closed with no request), AIR-27 (isolation, unset workspace sees nothing, insert with another id fails `42501`), AIR-28 (a saved host that now resolves to a private address gives `provider_error`).
- [x] 1.2 `apps/api/src/capabilities/ai-settings/routes.test.ts`: AIR-23 (GET hides the key), AIR-26 (member 403, admin DELETE 204; the routes answer through `createApp` with the `aiSettings` and `workspaces` deps; an admin `PUT` writes an audit event with the admin as actor), AIR-28 (PUT refuses endpoints with 400).

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_ai_provider_settings.sql` (`NNNN` = the next free number on main at build time): table with `-- owner: providers` on the line before `create table`, checks, enable and force RLS, four policies, grants to the app role, and the #10 audit trigger `audit_row_change('workspace_id', 'workspace_id')`.

## 3. Providers (`packages/ai/src/providers/`)

- [x] 3.1 `settings.ts`: save, read, delete and `createWorkspaceResolver` through `inWorkspace` (writes pass the actor), using the #17 secret helper from `@mycrm/shared/secrets` with associated data `ai-provider-key:<workspace_id>`, #14's endpoint check on save and #14's guarded fetch for OpenAI-compatible and Ollama providers.
- [x] 3.2 Export from `packages/ai/src/providers/index.ts`.
- [x] 3.3 `packages/ai/src/platform.ts` (#15): change the one resolver line to `createWorkspaceResolver(...)`.

## 4. API (`apps/api/src/capabilities/ai-settings/`)

- [x] 4.1 `GET`, `PUT`, `DELETE /api/settings/ai-provider` behind `requireRole('admin')` (#7), writes with actor `{ kind: "person", id: session.userId }`; types `AiProviderSettingView` and `AiProviderSettingInput` in `packages/shared/src/ai-settings.ts`; mount in `apps/api/src/app.ts` (design, Hot files).
- [x] 4.2 `apps/api/src/main.ts`: one line passing `aiSettings` deps to `createApp`, with `inWorkspace` built as `(id, fn, actor) => withWorkspace(pool, id, fn, actor)` and the encryption key #17 loads before `serve` (design, Hot files).

## 5. Finish

- [ ] 5.1 Run `npm run check` and fix all failures.
