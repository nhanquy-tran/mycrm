# Design: OpenAI-compatible and Ollama providers, workspace key

## Decisions a builder could get wrong

- **One provider for both.** OpenAI, Mistral, OpenRouter and Ollama (since 0.1.24, at `/v1`) all serve `POST /chat/completions`. Request: `{ model, max_tokens, messages: [{ role: "system", content }, { role: "user", content }] }`, header `Authorization: Bearer <key>` only when a key is set. Response: `choices[0].message.content`, `choices[0].finish_reason`, `usage.prompt_tokens`, `usage.completion_tokens` (missing usage counts as 0). `finish_reason` other than `stop` (for example `length`, `content_filter`) is a provider error. Cache tokens are reported as 0. Cost is `null` (unknown price), so these calls never count toward the cap (#15) but are still logged (#16).
- **Provider ids and hosts** for the egress log: `openai-compatible` or `ollama`, and the base URL's host.
- **Encryption.** The key is encrypted with the secret helper from #17 (`packages/shared`, AES-256-GCM, 12-byte random IV, `TOKEN_ENCRYPTION_KEY` as 32 bytes base64) with associated data `ai-provider-key:<workspace_id>`. A ciphertext copied to another workspace's row fails to decrypt. The stored value is the helper's versioned text form; the plain key exists only in memory during a call.
- **Resolver** `createWorkspaceResolver({ inWorkspace, platform, encryptionKey, env })` returns `resolveWorkspaceProvider(workspaceId)`, which reads the row through `inWorkspace` and builds the provider for each call (no cache, so a changed or removed setting applies at once). No row: the platform Anthropic provider. Decrypt failure, a refused endpoint or a store error: throws, and the router returns `provider_error` (#12). It never falls back to the platform key, because the owner chose where data goes.
- **Endpoint check** at `PUT`: parse the URL; no userinfo; require `https:` unless the flag is on; resolve the host with `dns.lookup(..., { all: true })` and refuse if any address is not public: loopback (127/8, ::1), private (10/8, 172.16/12, 192.168/16, fc00::/7), carrier-grade NAT (100.64/10), link-local (169.254/16, fe80::/10, which covers the 169.254.169.254 metadata address), unspecified (0.0.0.0/8, ::), multicast and reserved ranges, and IPv4-mapped IPv6 (`::ffff:a.b.c.d`) judged by its IPv4 address. `AI_ALLOW_PRIVATE_ENDPOINTS=true` lifts the address and `https` rules (self-hosting with a local Ollama).
- **Guarded fetch (no DNS-rebinding gap).** Checking at `PUT` and then calling `fetch` resolves the name twice, so a host could answer public at check time and private at connect time. The OpenAI-compatible provider therefore gets `createGuardedFetch(env)` from `endpoint.ts` instead of `globalThis.fetch`: a small fetch-shaped function over `node:https`/`node:http` `request` whose `lookup` option applies the same address rule to every resolved address before the socket connects, so the address checked is the address used. It follows no redirects, sends no cookies, uses the provider's timeout and refuses a response body over 1 MB (`bad_response`). No new dependency.
- **Anthropic kind** with the workspace's own key reuses the Anthropic provider factory (#13) with the decrypted key; models are the fixed 5.5 tiers and cost is priced as in #13.
- **Routes** (`apps/api/src/capabilities/ai-settings/`), behind the #7 role middleware with the admin role check:
  - `GET /api/settings/ai-provider` → `{ kind: "platform" }` or `{ kind, baseUrl, models: { small, mid, large }, keySet: boolean, updatedAt }`. Never the key or ciphertext.
  - `PUT /api/settings/ai-provider` `{ kind, baseUrl?, models?, apiKey? }`. `kind` is `anthropic`, `openai-compatible` or `ollama`. `openai-compatible` needs `baseUrl`, all three models and a key on first save; `ollama` needs the three models; `anthropic` needs a key. Omitting `apiKey` on update keeps the stored one. Returns the `GET` shape.
  - `DELETE /api/settings/ai-provider` → 204; the workspace goes back to the platform provider. Nothing is derived from this row (egress rows keep provider and host as text), so deleting it erases no history.

- **Database access.** `withWorkspace` lives in `apps/api/src/capabilities/workspaces` (#2), which `packages/ai` must not import (a package never depends on an app; the worker needs the same stores; #2's WSP-03 forbids pool access outside the context helpers). Every store function here takes the port `inWorkspace: <T>(workspaceId: string, fn: (client: PoolClient) => Promise<T>) => Promise<T>`; the API passes `(id, fn) => withWorkspace(pool, id, fn)`. No `pool.query` or `pool.connect` in `packages/ai`; tests pass a stub `inWorkspace` or one built on `withWorkspace`.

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
  updated_by uuid not null references users(id),
  updated_at timestamptz not null default now(),
  check (kind = 'anthropic' or (base_url is not null and model_small is not null and model_mid is not null and model_large is not null)),
  check (kind = 'ollama' or api_key_ciphertext is not null)
);
```

- `enable` and `force row level security`; policies for select, insert, update and delete with `using` and `with check` = `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`.
- Grants to the app role `mycrm_app` from #2: `select, insert, update, delete`. One row per workspace is the primary key, so two concurrent `PUT`s cannot create two rows (upsert `on conflict (workspace_id) do update`).
- Retention: lives until replaced, deleted or the workspace is deleted (cascade). Existing rows: none.

## Access

- Read: admins of the workspace through `GET /api/settings/ai-provider`; the resolver reads it for any task run in the workspace. RLS select policy limits rows to `app.workspace_id`.
- Write: admins through `PUT` and `DELETE` (admin role check, #7); RLS `with check` blocks another workspace's id.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` in every policy; the queries also filter by the session's workspace id.
- Volume: at most one row per workspace; no list query.
- Access columns: `workspace_id` comes from the session, never from the body; `updated_by` is the session user. Members and viewers cannot reach the write routes.

## Contracts

- Paths below are browser paths. nginx and the Vite proxy strip `/api` (#4), so Hono registers them without it.

- Exports from `@mycrm/ai`: `createOpenAiCompatibleProvider`, `resolveWorkspaceProvider`, save, read and delete functions for the setting (the only code that writes the table, in the `providers` capability).
- HTTP routes above; request and response types `AiProviderSettingView` and `AiProviderSettingInput` in `packages/shared`.
- No browser extension or installed-client contract.

## Hot files (merge-friendly)

- `apps/api/src/app.ts`: one optional deps key (`aiSettings?: AiSettingsDeps`) and one line `if (deps.aiSettings) app.route("/", aiSettingsRoutes(deps.aiSettings));` appended after the last capability mount. Nothing else in the file changes.
- `packages/shared/src/index.ts`: one line `export * from "./ai-settings.js";`; the types live in `packages/shared/src/ai-settings.ts`.
- `packages/ai/src/index.ts`: one line `export * from "./providers/index.js";`.
- `packages/ai/src/platform.ts`: one line changes: the resolver becomes `createWorkspaceResolver(...)` instead of the platform Anthropic provider (file created by #15).

## Failure modes

- Store error on read in the resolver: `provider_error`; no call. On `PUT`/`DELETE`: 503, nothing changed (one statement each).
- Decrypt failure (wrong `TOKEN_ENCRYPTION_KEY`, tampered or copied ciphertext): `provider_error` for every run in that workspace until the owner saves the key again; `GET` still works and shows `keySet: true`.
- `TOKEN_ENCRYPTION_KEY` missing or not 32 bytes: the API refuses to start (helper from #17).
- Endpoint refused at `PUT`: 400 `endpoint_not_allowed`, nothing stored; refused at call time: `provider_error`.
- Endpoint non-2xx, timeout, `length` or `content_filter`: provider error, no output.

## Alternatives

- Native Ollama `/api/chat` client: a second request shape for no gain; Ollama's `/v1` endpoint is enough.
- The official `openai` SDK: one endpoint does not justify a dependency, and the SDK's retries would send data more than once per logged call.
- Falling back to the platform key when the workspace's provider fails: simpler for uptime, but it sends data to a provider the owner turned away from. Rejected (CLAUDE.md rule 7).
- Storing the key in plain text behind RLS: a database dump would leak every key.

## ADR impact

- Follows ADR-0007 (providers only inside `packages/ai`, all calls through the router).
- Stores a new secret (workspace API key), encrypted with the scheme #17 proposes as an ADR (secrets at rest, AES-256-GCM with `TOKEN_ENCRYPTION_KEY`); no further ADR.
