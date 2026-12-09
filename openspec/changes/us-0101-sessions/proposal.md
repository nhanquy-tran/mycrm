Depends on: #2
Touches: workspaces, packages/db/migrations, apps/api/src/app.ts, apps/api/src/main.ts, packages/shared/src/index.ts, docker-compose.yml
Story: US-0101
Feature: F-01
Implements #4

## Why

After sign-in (#3) a person needs to stay signed in, every API call must know which user and workspace it acts for, and a missing, forged, expired or revoked session must be refused (fail closed). Sessions are ours to build (ADR-0001).

## What Changes

- Migration `NNNN_sessions.sql` (next free number on main at build time): a `sessions` table (workspace-scoped, forced RLS) storing only a keyed hash of the session token, and a security-definer lookup function `session_lookup` callable by `mycrm_app`.
- In `apps/api/src/capabilities/workspaces/`: `signValue` and `verifySignedValue` (HMAC-SHA256 with `SESSION_SECRET`), `createSession` (used by #3 after sign-in), the `requireSession` middleware that answers 401 for a missing or invalid session, `GET /me` and `POST /auth/sign-out`.
- `loadSessionConfig` reads `SESSION_SECRET` and `PUBLIC_URL`; the API refuses to start without a secret of at least 32 characters.
- `MeResponse` and `WorkspaceRole` types in `packages/shared` for the web shell (#5).

## Capabilities

### New Capabilities
- `workspaces`: adds sessions to the capability started by #2.

## Out of scope

- Signing in and creating the first session's user (#3 calls `createSession`); web pages (#5).
- Sliding expiry, "remember me", listing or revoking other devices' sessions, switching workspace within a session.
- Purging expired session rows (a later worker job; see design, retention).
- Secret rotation without signing everyone out.

## Impact

- New: `packages/db/migrations/`NNNN_sessions.sql` (next free number on main at build time); session files and tests under `apps/api/src/capabilities/workspaces/`.
- Changed: `apps/api/src/app.ts` (mounts the workspaces routes), `apps/api/src/main.ts` (loads session config, passes the pool), `packages/shared/src/index.ts` (two types), `docker-compose.yml` (api gets a dev-only `SESSION_SECRET` default and `PUBLIC_URL`, or the stack would no longer start). `.env.example` already names `SESSION_SECRET` and `PUBLIC_URL`.
