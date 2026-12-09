# Notes: us-1302-provider-settings

## Test concerns

- `packages/db/src/isolation.db.test.ts` (WSP-60 and WSP-61) fail: `ai_provider_settings [fixture] no fixture for ai_provider_settings`. The file says "later changes add their own entry here", and every tenant table needs one fixture in `fixtures`. The test writer did not add an entry for `ai_provider_settings`, and developers cannot edit test files. Needed: an `ai_provider_settings` fixture, inserted as the owner, for example:
  `insert into ai_provider_settings (workspace_id, kind, base_url, model_small, model_mid, model_large, api_key_ciphertext) values ($1, 'openai-compatible', 'https://llm.example.test/v1', 's', 'm', 'l', 'v1.a.b.c')` (the audit trigger needs `app.actor_kind` set to `system` in that transaction, as the other fixtures do).
  The table itself has forced RLS, four policies and the grants; AIR-27 in `settings.db.test.ts` proves isolation as `mycrm_app`.

## Summary

- Migration `0011_ai_provider_settings.sql`: table (owner: providers), checks, forced RLS, four policies, grants, audit trigger.
- `packages/ai/src/providers/settings.ts`: save (validates, endpoint check, encrypts with AAD `ai-provider-key:<workspace_id>`, upsert, keeps the stored key when `apiKey` is omitted), read, delete, `createWorkspaceResolver` (no row: platform provider; undecryptable key or refused endpoint: throws, so the router returns `provider_error`; never falls back). `SettingsError` is exported for the routes.
- `packages/ai/src/platform.ts`: the router's resolver is now `createWorkspaceResolver`; `createPlatformRouter` takes `encryptionKey` (required; it had no callers).
- API: `GET`/`PUT`/`DELETE /settings/ai-provider` behind `requireRole("admin")`, writes with the person actor; wired in `app.ts` and `main.ts`.
- Ollama without `baseUrl` stores the default `http://localhost:11434/v1` (the table requires a base URL for non-Anthropic kinds); it needs `AI_ALLOW_PRIVATE_ENDPOINTS=true` to pass the endpoint check.
- Verification: `settings.db.test.ts` (AIR-23, 24, 27, 28) and `routes.test.ts` (AIR-23, 26, 28) pass against Postgres. `npm run check`: all pass except the two isolation tests above. `npm run build` passes.

## Debugging

- **WSP-60 and WSP-61 (`packages/db/src/isolation.db.test.ts`)**
  - Root cause: the isolation suite needs one fixture per tenant table, and migration 0011 added `ai_provider_settings` without one. The finding was `ai_provider_settings [fixture] no fixture for ai_provider_settings`. The table itself is correct: forced RLS, four policies and grants, and the WSP-62 to WSP-65 checks pass once a fixture exists.
  - Evidence: `.factory/tmp/green.log` and `check.log` show only those two failures. The test file says "later changes add their own entry here". The developer's `## Test concerns` reports the same gap.
  - Verdict: test (missing fixture data). The code is unchanged.
  - Change: added an `ai_provider_settings` entry to `fixtures`, modelled on `ai_budgets`. It sets `app.actor_kind` to `system`, inserts an `openai-compatible` row as the owner, and returns `workspaceId`. No assertion was changed, deleted or loosened.
- After the change, `npx vitest run packages/db/src/isolation.db.test.ts` passes 7 of 7, and `npm run check` passes all 55 files and 218 tests.

## Docs to update

- `docs/architecture.md` / platform notes: mention `ai_provider_settings` and the workspace resolver in the AI router section.
