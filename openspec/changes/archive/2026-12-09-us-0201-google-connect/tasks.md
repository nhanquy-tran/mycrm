# Tasks

## 1. Tests first (each test title starts with its requirement ID; stub fetch for every Google endpoint, never the network)

- [x] 1.1 `packages/shared/src/secrets/secrets.test.ts`: ONB-09 (missing or short key throws at startup; wrong key and wrong associated data fail to decrypt), plus the round trip used by ONB-03.
- [x] 1.2 `apps/api/src/capabilities/connections/google.test.ts`: ONB-01 (start redirect and 401), ONB-02 (state mismatch, other user's cookie), ONB-04 (missing scope, no refresh token, revoke called), ONB-05 (500 and timeout), ONB-07 (list hides tokens, disconnect when revoke fails; the routes answer through `createApp` with the `connections` and `workspaces` deps), with an injected store.
- [x] 1.3 `apps/api/src/capabilities/connections/connections.db.test.ts` (real Postgres, as `mycrm_app`): ONB-03 (ciphertext only, bound to user and workspace), ONB-06 (reconnect replaces and revokes; two concurrent upserts end with one row), ONB-08 (isolation by workspace and user; unset context sees nothing; insert for another workspace fails `42501`), ONB-09 (wrong key marks the row `error`). Writes pass the actor, so these tests run with the #10 audit trigger in place.

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_mailbox_connections.sql` (`NNNN` = the next free number on main at build time): table with `-- owner: connections` on the line before `create table`, checks, unique constraint, enable and force RLS, four policies on workspace and user, grants to `mycrm_app` with the column-limited update, and the #10 audit trigger (design, Audit).

## 3. Secrets (`packages/shared/src/secrets/`)

- [x] 3.1 `encryptSecret`, `decryptSecret`, `loadEncryptionKey` (AES-256-GCM, `v1.` text form, associated data); export them only through the server-only subpath `"./secrets": "./src/secrets/index.ts"` in `packages/shared/package.json`, never from `packages/shared/src/index.ts` (the web bundle imports that index).

## 4. Connections (`apps/api/src/capabilities/connections/`)

- [x] 4.1 `google.ts`: start and callback per design.md (PKCE, signed `mycrm_connect` cookie with #4's helpers, token exchange, scope and refresh-token checks, revoke).
- [x] 4.2 `store.ts`: writes pass the actor to `withWorkspace` (design, Audit); inside the #2 `withWorkspace` callback, first `select set_config('app.user_id', $1, true)`; no own pool access; upsert, read, delete; `readRefreshToken` marks `error` on decrypt failure.
- [x] 4.3 `routes.ts`: `GET /connections/google/start`, `GET /connections/google/callback`, `GET /connections`, `DELETE /connections/google` behind `requireSession` (#4); type `MailboxConnectionView` in `packages/shared/src/connections.ts` with one `export *` line in the shared index; `index.ts`; mount in `apps/api/src/app.ts` with one deps key and one line (design, Hot files).
- [x] 4.4 Startup key check: in `apps/api/src/main.ts` call `loadEncryptionKey(process.env)` before `serve`, so a missing or short key stops the process before it listens (design, Startup and wiring).
- [x] 4.5 `apps/api/src/main.ts`: one line passing `connections` deps (pool, session config, encryption key, Google settings) to `createApp` (design, Hot files).

## 5. Finish

- [x] 5.1 `.env.example`: add `TOKEN_ENCRYPTION_KEY=` (name only).
- [x] 5.2 Run `npm run check` and fix all failures.
