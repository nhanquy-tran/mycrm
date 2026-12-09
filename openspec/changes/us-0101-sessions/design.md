## Context

#2 gives the tenancy tables, the role `mycrm_app` and the transaction helpers (workspace context and app-role-only context, exported from the capability index). This change adds server-side sessions. Requests reach the API through nginx or the Vite proxy, both of which strip the `/api` prefix: the browser calls `/api/me`, Hono sees `/me`.

## Decisions

- **Token and cookie:** a session token is 32 random bytes (`crypto.randomBytes`), base64url. The cookie `mycrm_session` holds `signValue(token)` = `<token>.<base64url HMAC-SHA256(SESSION_SECRET, "cookie:" + token)>`. `verifySignedValue` splits on the last `.`, recomputes and compares with `crypto.timingSafeEqual` (length checked first); a bad signature returns null and no database call is made.
- **Stored hash:** the database stores only `token_hash` = hex HMAC-SHA256(SESSION_SECRET, `"session:" + token`) (keyed, never a plain hash). The raw token is never stored or logged.
- **Expiry:** absolute, 168 hours from creation; cookie `Max-Age` matches. No sliding renewal.
- **Cookie attributes:** HttpOnly, `SameSite=Lax`, `Path=/`, Secure when `PUBLIC_URL` starts with `https://`. Sign-out clears it with `Max-Age=0`. `SameSite=Lax` stops cross-site POSTs carrying the cookie, which covers CSRF on sign-out.
- **Lookup:** `requireSession` verifies the signature, hashes the token, and in an app-role-only transaction calls `select * from session_lookup($1)`. A row means admitted: it sets `c.set("session", SessionContext)` with sessionId, userId, workspaceId, `role`. Routes then use the workspace context helper with `session.workspaceId`.
- **`createSession(client, { userId, workspaceId }, config)`** runs inside a workspace-context transaction (the caller's), inserts the row and returns `{ cookie, expiresAt }`. RLS checks the workspace and the membership.
- **Config:** `loadSessionConfig(env)` returns `{ secret, ttlHours: 168, secureCookie }` and throws when `SESSION_SECRET` is missing or shorter than 32 characters; `main.ts` calls it before `serve`, so the process exits instead of running with a weak secret.
- **App wiring:** createApp deps gain an optional `workspaces: { pool, session }`; `main.ts` always passes it. When absent (the existing health tests) the routes are not mounted; health endpoints are unchanged.

## Data model

Migration `packages/db/migrations/NNNN_sessions.sql` (next free number on main at build time) (owner capability `workspaces`; `-- owner: workspaces` on the line before `create table`).

`sessions`: `id uuid pk default gen_random_uuid()`, `workspace_id uuid not null references workspaces(id) on delete cascade`, `user_id uuid not null references users(id) on delete cascade`, `token_hash text not null unique`, `created_at timestamptz not null default now()`, `expires_at timestamptz not null`, `revoked_at timestamptz`. Index on `user_id`. Enable and force RLS.

Policies for `mycrm_app` (`<ctx>` = `nullif(current_setting('app.workspace_id', true), '')::uuid`):
- select: `workspace_id = <ctx>`;
- insert with check: `workspace_id = <ctx> and exists (select 1 from public.workspace_members m where m.workspace_id = sessions.workspace_id and m.user_id = sessions.user_id)`;
- update using and with check: `workspace_id = <ctx>`.

Grants: `select, insert` and `update (revoked_at)` on `sessions` to `mycrm_app`; no delete.

Function `public.session_lookup(p_token_hash text) returns table (session_id uuid, user_id uuid, workspace_id uuid, role text)`: `language sql stable security definer set search_path = ''`; joins `public.sessions` to `public.workspace_members` on workspace and user; only rows with `revoked_at is null and expires_at > now()`. `revoke execute ... from public; grant execute ... to mycrm_app`.

Retention: revoked and expired rows stay until a purge job (later worker story) deletes them 30 days after expiry. Deleting a workspace or user cascades to its sessions, which only signs people out; nothing earned or historical hangs off a session.

## Access

- Read: `mycrm_app` reads sessions only in their own workspace (select policy); token lookups before a workspace is known go through `session_lookup`, which returns only a live session for a current member.
- Write: `mycrm_app` inserts sessions for members of the context workspace and may set only `revoked_at`; no deletes.
- Filter: RLS on `app.workspace_id`; sign-out also filters by `id = session.sessionId`.
- Volume: lookups return at most one row (`token_hash` unique); no list reads.
- Access columns: `workspace_id`, `user_id`, `token_hash`, `expires_at` decide access; the app role cannot update them (column grant is `revoked_at` only).

## Contracts

- `GET /me` (browser `/api/me`): 200 `MeResponse` = `{ user: { id, email, displayName: string | null }, workspace: { id, name }, role: WorkspaceRole }`; 401 `{ "error": "unauthenticated" }`; 503 `{ "error": "unavailable" }`.
- `POST /auth/sign-out` (browser `/api/auth/sign-out`): 204 and a cleared cookie, also when there was no valid session; 503 `{ "error": "unavailable" }` with the cookie cleared when revocation fails.
- `packages/shared/src/index.ts` adds `MeResponse` and `WorkspaceRole` (`'admin' | 'member' | 'viewer'`; the API capability re-exports this one instead of its own).
- Capability index exports `requireSession`, `createSession`, `signValue`, `verifySignedValue`, `loadSessionConfig` and the `SessionContext` type.

## Failure modes

- Missing cookie, bad signature, unknown, expired or revoked token, or membership removed: 401, no handler runs.
- Database error during lookup or `GET /me`: 503, never admitted (the handler does not run).
- Database error during sign-out: 503, cookie cleared; the session row stays valid until expiry and the web shell tells the user (#5).
- `SESSION_SECRET` missing or short: process does not start.
- Secret changed: every cookie fails verification, everyone is signed out (accepted).

## Alternatives

- **Stateless signed cookie (no table):** simpler, but cannot be revoked on sign-out or when a member is removed. Rejected.
- **Plain random token without HMAC signature:** works with the hashed lookup alone, but the issue asks for a signed cookie and the signature lets forged cookies be refused without a database round trip.
- **A session library or JWT:** adds a dependency for about 80 lines of code we must test anyway; no new dependency here.

## ADR impact

Follows ADR-0001 (our own auth and RLS on Postgres) and ADR-0008. New stored data is limited to a keyed token hash and timestamps; no new ADR.
