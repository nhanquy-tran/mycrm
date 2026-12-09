# Design: connect a Google mailbox and calendar

#2 gives `mailbox_connections` its tenancy (workspaces, users, role `mycrm_app`, the workspace transaction helper). #3 gives the Google client settings and the OAuth pattern (fixed endpoints, PKCE, signed cookie). #4 gives the session middleware (session with user id, workspace id, role) and the signed-value helpers. nginx and the Vite proxy strip `/api`: Google redirects the browser to `${PUBLIC_URL}/api/connections/google/callback`, Hono serves `/connections/google/callback`.

## Decisions a builder could get wrong

- **Separate from sign-in.** Sign-in (#3) asks only `openid email profile` and no refresh token. Connecting asks for the read-only mail and calendar scopes with offline access in its own flow, so a person can sign in without granting mailbox access. Same Google client id and secret (`docs/setup/oauth.md`).
- **Start** (`GET /connections/google/start`, session required, any role): `state` (16 random bytes) and PKCE `code_verifier` (32 random bytes), `code_challenge` S256. Cookie `mycrm_connect` = signed `{ state, verifier, userId, workspaceId, exp }` (10 minutes), HttpOnly, `SameSite=Lax`, `Path=/`, Secure as for the session cookie. Redirect 302 to `https://accounts.google.com/o/oauth2/v2/auth` with `response_type=code`, `client_id`, `redirect_uri=${PUBLIC_URL}/api/connections/google/callback`, the four scopes, `access_type=offline`, `prompt=consent` (Google returns a refresh token only on consent), `include_granted_scopes=false`, `state`, `code_challenge`, `code_challenge_method=S256`, and `login_hint` = the session user's email.
- **Callback** order; any failure redirects 302 to `${PUBLIC_URL}/settings/connections?error=<code>`, clears `mycrm_connect` and stores nothing:
  1. Session required; cookie present, signature valid, not expired, `state` equal (timing-safe), cookie user and workspace equal to the session's; `error=access_denied` from Google → `cancelled`. Otherwise `invalid_request`, no call to Google.
  2. `POST https://oauth2.googleapis.com/token` (form: code, client id and secret, redirect URI, `grant_type=authorization_code`, `code_verifier`), 10 s timeout. Error, timeout or non-JSON → `provider_error`.
  3. Granted `scope` (space-separated) must contain both `gmail.readonly` and `calendar.readonly`, and `refresh_token` must be present; otherwise revoke the returned token at `https://oauth2.googleapis.com/revoke` (best effort) → `missing_scope` or `no_refresh_token`.
  4. Account email from the `id_token` payload's `email` (the token came straight from Google's token endpoint over TLS, so its claims are trusted without a signature check, as OIDC allows for the code flow); `email_verified` must be true → else `invalid_token`.
  5. In one workspace transaction: read the existing row for (workspace, user, `google`) if any, then upsert the new row. After commit, revoke the old refresh token at Google if it differs (best effort, logged on failure without the token).
  6. Redirect to `${PUBLIC_URL}/settings/connections?connected=google`.
- **Encryption** (`packages/shared/src/secrets/`): AES-256-GCM, 12-byte random IV per value, 16-byte tag. Stored text form `v1.<iv>.<tag>.<ciphertext>` (base64url); the `v<n>` prefix names the key version that encrypted the value. Associated data for this table: `mailbox-refresh-token:<workspace_id>:<user_id>`, so a ciphertext moved to another row does not decrypt. `TOKEN_ENCRYPTION_KEY` is base64 of exactly 32 bytes; the API refuses to start when it is missing or the wrong length. The key, plain tokens and ciphertexts are never logged or put in an error message.
- **Server-only import.** `apps/web` imports `@mycrm/shared` (`apps/web/src/App.tsx:2`), and the helper uses `node:crypto`. So the helper is NOT re-exported from `packages/shared/src/index.ts`; it is a second entry in `packages/shared/package.json` `exports`: `"./secrets": "./src/secrets/index.ts"`, imported as `@mycrm/shared/secrets` by the API and by `packages/ai` (#32). The browser bundle never sees it.
- **Key rotation story (not built in this change).** Rotation adds `TOKEN_ENCRYPTION_KEY_V2`; `encryptSecret` then writes `v2.` values, `decryptSecret` picks the key by prefix, a one-off job re-encrypts `v1.` rows, and `TOKEN_ENCRYPTION_KEY` (v1) is removed once no `v1.` value is left. The column check accepts any `v<n>.` prefix so rotation needs no change to it. A leaked key is handled the same way plus revoking every stored Google token (users reconnect).
- **User context.** `withWorkspace` (#2) sets only `app.workspace_id`. The store's first statement inside the `withWorkspace` callback is `select set_config('app.user_id', $1, true)` (transaction-local, parameterised), so no second transaction helper is written and #2's rule that no API module calls `pool.query`/`pool.connect` outside the context helpers still holds.
- **Only the refresh token is kept.** Access tokens are short-lived; later sync changes get a fresh one with the refresh token. Nothing else from Google's response is stored except the granted scopes and the account email.
- **List and disconnect** (session required): `GET /connections` returns the session user's rows in the session's workspace: `{ provider, accountEmail, scopes, status, connectedAt }`. `DELETE /connections/google` decrypts the token, revokes it at Google (5 s timeout), then deletes the row whatever the revoke result, and answers `{ revoked: true | false }`. Nothing is derived from a connection yet (no sync in this wave); sync changes will say what happens to captured mail on disconnect.

## Audit

- `mailbox_connections` is a workspace table, so the migration attaches the ADR-0010 trigger `audit_row_change('id', 'workspace_id')` (#10). #10's coverage test fails the build without it. The trigger records column names only, so neither the token nor its ciphertext reaches `audit_events`.
- Actor: the store passes the actor to `withWorkspace` (#10). The callback upsert and `DELETE /connections/google` pass `{ kind: "person", id: session.userId }`. `readRefreshToken` marks a row `error` with `{ kind: "system", id: null }` when a job calls it and with the person when a request does. A write without an actor fails and rolls back (ADR-0010), which the callback reports as `unavailable` (new token revoked best effort).
- Order: this change depends on #10, so the trigger function and the actor argument of `withWorkspace` exist when it is built.

## Startup and wiring

- Startup key check: `apps/api/src/main.ts` calls `loadEncryptionKey(process.env)` before `serve`, next to #4's session config check. A missing key or one that is not 32 bytes after base64 decoding throws, so the process exits before it listens; the error names the variable, never its value.
- `main.ts` passes the connection deps to the app (Hot files). Without that line the routes exist only in tests, so a scenario builds the app with the deps `main.ts` passes.

## Data model

`packages/db/migrations/NNNN_mailbox_connections.sql` (`NNNN` = the next free number on main at build time; never hard-coded, builds land in dependency order):

```sql
-- owner: connections
create table mailbox_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  provider text not null check (provider in ('google')),
  account_email text not null check (account_email = lower(account_email)),
  scopes text[] not null,
  refresh_token_ciphertext text not null check (refresh_token_ciphertext ~ '^v[0-9]+\.'),
  status text not null default 'active' check (status in ('active', 'error')),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id, provider)
);
```

- `enable` and `force row level security`. Policies for select, insert, update and delete with `using` and `with check` = `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid and user_id = nullif(current_setting('app.user_id', true), '')::uuid`. The store sets `app.user_id` transaction-locally inside the `withWorkspace` callback (Decisions, User context), so a teammate in the same workspace cannot read another person's token row.
- Grants to `mycrm_app`: select, insert, delete, and `update (scopes, refresh_token_ciphertext, account_email, status, updated_at)`; `workspace_id`, `user_id` and `provider` cannot change.
- The unique constraint makes two concurrent callbacks for the same user end with one row (upsert `on conflict (workspace_id, user_id, provider) do update`).
- Audit trigger as in Audit above.
- Retention: until disconnect, user removal or workspace deletion (cascades). A refresh token is a credential, so the row is deleted, not kept, on disconnect. Existing rows: none.

## Access

- Read: the connected user only, in their workspace, through `GET /connections`; RLS policy on `app.workspace_id` and `app.user_id`. Later sync jobs read as that user's context.
- Write: the connected user through the callback (insert, update) and `DELETE /connections/google`; nobody else. RLS `with check` blocks another workspace or user id.
- Filter: `workspace_id = <ctx workspace> and user_id = <ctx user>` in every policy; the queries also filter by the session's ids.
- Volume: at most one row per user per provider; no list can pass a handful of rows.
- Access columns: `workspace_id` and `user_id` come from the session and the signed cookie, never from the request; they are not in the update grant.

## Contracts

- HTTP (browser paths): `GET /api/connections/google/start` → 302 to Google, 401 without session. `GET /api/connections/google/callback` → 302 to `/settings/connections?connected=google` or `?error=` one of `cancelled`, `invalid_request`, `provider_error`, `missing_scope`, `no_refresh_token`, `invalid_token`, `unavailable`. `GET /api/connections` → 200 `MailboxConnectionView[]`. `DELETE /api/connections/google` → 200 `{ revoked }`, 404 when not connected.
- `@mycrm/shared/secrets` (server-only subpath) exports `encryptSecret`, `decryptSecret`, `loadEncryptionKey`. `@mycrm/shared` exports the type `MailboxConnectionView`.

## Hot files (merge-friendly)

- `apps/api/src/app.ts`: one optional deps key (`connections?: ConnectionDeps`) and one line `if (deps.connections) app.route("/", connectionRoutes(deps.connections));` appended after the last capability mount. No other edit to the file.
- `apps/api/src/main.ts`: one line `const encryptionKey = loadEncryptionKey(process.env);` before `serve`, and one line adding `connections: { pool, session, encryptionKey, google }` to the app deps (Google client settings from #3). #32 reuses the same key value. Nothing else in the file changes.
- `packages/shared/src/index.ts`: one line `export * from "./connections.js";`; `MailboxConnectionView` lives in `packages/shared/src/connections.ts`.
- `packages/shared/package.json`: the `./secrets` export entry.
- Migration: `NNNN` is the next free number on main when this is built; #32 depends on this change and so takes a higher number automatically.
- The capability index `apps/api/src/capabilities/connections/index.ts` exports `connectionRoutes` and `readRefreshToken` (for later sync changes; returns the decrypted token for the context user only).

## Failure modes

- Google token endpoint down, slow (10 s) or erroring: `provider_error`, nothing stored.
- Scope not granted or no refresh token: token revoked best effort, nothing stored.
- Database down during the upsert: `unavailable`, the new token is revoked best effort, the old row stays as it was.
- Revoke of the old or disconnected token fails: logged without the token; the local row is replaced or deleted anyway, since a token we no longer hold cannot be used by us.
- `TOKEN_ENCRYPTION_KEY` missing or wrong length: the API does not start (startup check in `main.ts`). Wrong key later (decrypt fails): `readRefreshToken` throws and the row is set to `status = 'error'`; the user reconnects.
- Forged or replayed callback: state and cookie checks fail, `invalid_request`, no call to Google.

## Alternatives

- Ask for the mail and calendar scopes at sign-in: one consent screen, but every sign-in would grant mailbox access and store a refresh token; separate flows keep consent explicit.
- Store tokens in plain text behind RLS: a database dump or backup would leak mailbox access for every user.
- Encrypt with `pgcrypto` in SQL: the key would travel in SQL parameters and could reach database logs; encrypting in the API keeps it out of Postgres.
- A Google API client library: four HTTP calls do not justify it, and #3 already uses plain `fetch`.

## ADR impact

- Follows ADR-0001, ADR-0003 (clean room), CLAUDE.md rules 2 and 7.
- New stored data: refresh tokens (a credential) and the account email. Proposed ADR-0009 "Secrets at rest", for the owner to add (spec PRs do not edit `docs/`): third-party credentials (OAuth refresh tokens, workspace API keys) are stored only as AES-256-GCM ciphertext with a key from `TOKEN_ENCRYPTION_KEY`, outside the database; associated data binds each value to its row's owner; plain values exist only in memory; rows are deleted on disconnect; key rotation adds a new version prefix.

## Wiring

Forms: none in this change; the Connect button and connections page are a follow-up item.
Navigation: `GET /api/connections/google/start` → Google consent → `GET /api/connections/google/callback` → redirect to `/settings/connections?result=<code>`.
