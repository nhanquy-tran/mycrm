# Design: workspace AI provider settings

Builds on #14 (OpenAI-compatible and Ollama providers, endpoint check, guarded fetch), #15 (`packages/ai/src/platform.ts`), #17 (secret helper `@mycrm/shared/secrets`, `TOKEN_ENCRYPTION_KEY` loaded at startup), #10 (audit trigger, actor on the workspace helper) and #7 (role checks).

## Decisions a builder could get wrong

- **Encryption.** The key is encrypted with the secret helper from #17 (AES-256-GCM, 12-byte random IV, `TOKEN_ENCRYPTION_KEY` as 32 bytes base64) with associated data `ai-provider-key:<workspace_id>`. A ciphertext copied to another workspace's row fails to decrypt. The stored value is the helper's versioned text form; the plain key exists only in memory during a call (ADR-0009).
- **Resolver** `createWorkspaceResolver({ inWorkspace, platform, encryptionKey, env })` returns the router's resolver, which reads the row through `inWorkspace` and builds the provider for each call (no cache, so a changed or removed setting applies at once). No row: the platform Anthropic provider. Decrypt failure, a refused endpoint or a store error: throws, and the router returns `provider_error` (#12). It never falls back to the platform key, because the owner chose where data goes. OpenAI-compatible and Ollama providers are built with #14's guarded fetch, never `globalThis.fetch`.
- **Anthropic kind** with the workspace's own key reuses the Anthropic provider factory (#13) with the decrypted key; models are the fixed 5.5 tiers and cost is priced as in #13.
- **Save-time check.** `PUT` runs #14's endpoint check on the base URL before anything is stored; a refusal is 400 `endpoint_not_allowed`. The guarded fetch checks again at every call, so a host that later resolves to a private address fails the run.
- **Routes** (`apps/api/src/capabilities/ai-settings/`), behind the #7 role middleware with `requireRole('admin')`:
  - `GET /api/settings/ai-provider` → `{ kind: "platform" }` or `{ kind, baseUrl, models: { small, mid, large }, keySet: boolean, updatedAt }`. Never the key or ciphertext.
  - `PUT /api/settings/ai-provider` `{ kind, baseUrl?, models?, apiKey? }`. `kind` is `anthropic`, `openai-compatible` or `ollama`. `openai-compatible` needs `baseUrl`, all three models and a key on first save; `ollama` needs the three models; `anthropic` needs a key. Omitting `apiKey` on update keeps the stored one. Returns the `GET` shape.
  - `DELETE /api/settings/ai-provider` → 204; the workspace goes back to the platform provider. Nothing is derived from this row (egress rows keep provider and host as text), so deleting it erases no history.
- **Database access.** `withWorkspace` lives in `apps/api/src/capabilities/workspaces` (#2), which `packages/ai` must not import (a package never depends on an app; the worker needs the same stores; #2's WSP-03 forbids pool access outside the context helpers). Every store function takes the port `inWorkspace: <T>(workspaceId: string, fn: (client: PoolClient) => Promise<T>, actor?: Actor) => Promise<T>` (`Actor` from `@mycrm/shared`, #10). No `pool.query` or `pool.connect` in `packages/ai`; tests pass a stub `inWorkspace` or one built on `withWorkspace`.

## Audit

- `ai_provider_settings` is a workspace table, so the migration attaches the ADR-0010 trigger `audit_row_change('workspace_id', 'workspace_id')` (#10) for insert, update and delete. #10's coverage test fails the build without it.
- Actor: the routes pass `{ kind: "person", id: session.userId }` to `inWorkspace` for `PUT` and `DELETE`. The resolver only reads and passes no actor. The column `api_key_ciphertext` is recorded by name only; ADR-0010 never stores values.
- Order: this change depends on #10, so the trigger function exists when the migration runs.

## Data model

`packages/db/migrations/NNNN_ai_provider_settings.sql` (`NNNN` = the next free number on main at build time; never hard-coded, builds land in dependency order):

```sql
-- owner: providers
create table ai_provider_settings (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  kind text not null check (kind in ('anthropic', 'openai-compatible', 'ollama')),
  base_url text check (base_url is null or base_url ~ '^https?://'),
  model_small text, model_mid text, model_large text,
  api_key_ciphertext text,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (kind = 'anthropic' or (base_url is not null and model_small is not null and model_mid is not null and model_large is not null)),
  check (kind = 'ollama' or api_key_ciphertext is not null)
);
```

- `enable` and `force row level security`; policies for select, insert, update and delete with `using` and `with check` = `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`.
- Grants to the app role `mycrm_app` from #2: `select, insert, update, delete`. One row per workspace is the primary key, so two concurrent `PUT`s cannot create two rows (upsert `on conflict (workspace_id) do update`).
- Audit trigger as in Audit above.
- Retention: lives until replaced, deleted or the workspace is deleted (cascade). Existing rows: none.

## Access

- Read: admins of the workspace through `GET /api/settings/ai-provider`; the resolver reads it for any task run in the workspace. RLS select policy limits rows to `app.workspace_id`.
- Write: admins through `PUT` and `DELETE` (admin role check, #7); RLS `with check` blocks another workspace's id.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy; the queries also filter by the session's workspace id.
- Volume: at most one row per workspace; no list query.
- Access columns: `workspace_id` comes from the session, never from the body; `updated_by` is the session user. Members and viewers cannot reach the write routes.

## Contracts

- Paths are browser paths. nginx and the Vite proxy strip `/api` (#4), so Hono registers them without it.
- Exports from `@mycrm/ai`: `createWorkspaceResolver` and the save, read and delete functions for the setting (the only code that writes the table, in the `providers` capability).
- HTTP routes above; request and response types `AiProviderSettingView` and `AiProviderSettingInput` in `packages/shared`.
- No browser extension or installed-client contract.

## Hot files (merge-friendly)

- `apps/api/src/app.ts`: one optional deps key (`aiSettings?`) and one line `if (deps.aiSettings) app.route("/", aiSettingsRoutes(deps.aiSettings));` appended after the last capability mount. Nothing else in the file changes.
- `apps/api/src/main.ts`: one line adding `aiSettings: { inWorkspace: (id, fn, actor) => withWorkspace(pool, id, fn, actor), encryptionKey, env: process.env }` to the `createApp` deps, where `encryptionKey` is the value #17 loads before `serve`. Nothing else in the file changes.
- `packages/shared/src/index.ts`: one line `export * from "./ai-settings.js";`; the types live in `packages/shared/src/ai-settings.ts`.
- `packages/ai/src/providers/index.ts`: one export line.
- `packages/ai/src/platform.ts`: one line changes: the resolver becomes `createWorkspaceResolver(...)` instead of the platform Anthropic provider (file created by #15).

## Failure modes

- Store error on read in the resolver: `provider_error`; no call. On `PUT`/`DELETE`: 503, nothing changed (one statement each).
- Audit insert fails: the trigger raises, the `PUT` or `DELETE` rolls back and answers 503.
- Decrypt failure (wrong `TOKEN_ENCRYPTION_KEY`, tampered or copied ciphertext): `provider_error` for every run in that workspace until the owner saves the key again; `GET` still works and shows `keySet: true`.
- `TOKEN_ENCRYPTION_KEY` missing or not 32 bytes: the API refuses to start (#17's startup check in `main.ts`).
- Endpoint refused at `PUT`: 400 `endpoint_not_allowed`, nothing stored; refused at call time: `provider_error`.

## Alternatives

- Falling back to the platform key when the workspace's provider fails: simpler for uptime, but it sends data to a provider the owner turned away from. Rejected (CLAUDE.md rule 7).
- Storing the key in plain text behind RLS: a database dump would leak every key.
- Caching the resolved provider per workspace: fewer reads, but a removed or changed setting would keep sending data to the old endpoint until the cache expires.

## ADR impact

- Follows ADR-0007 (providers only inside `packages/ai`, all calls through the router), ADR-0009 (secrets at rest) and ADR-0010 (audit trigger, actor set on every write).
- No new ADR.

Deleting a user: `updated_by` becomes null (`on delete set null`); the audit trigger keeps the person id in `audit_events`.
