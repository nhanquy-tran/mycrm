## 1. Tests first

- [x] 1.1 Write `apps/api/src/capabilities/workspaces/session.test.ts` (unit, fake pool): `WSP-22 a cookie with a tampered signature gets 401 without a database lookup`, `WSP-24 a request without a session cookie gets 401`, `WSP-28 a database failure during session lookup answers 503 and never admits`, `WSP-29 the API refuses to start without a SESSION_SECRET of at least 32 characters`.
- [x] 1.2 Write `apps/api/src/capabilities/workspaces/session-db.test.ts` (real Postgres from `DATABASE_URL`, same skip rule and seeding as #2's `rls.test.ts`; requests go through `createApp(...).request`): `WSP-20 sessions are readable only in their own workspace`, `WSP-20 no workspace context sees no sessions`, `WSP-21 a new session stores a keyed hash, never the raw token`, `WSP-23 a valid session cookie reaches GET /me with the user, workspace and role`, `WSP-23 the session cookie is HttpOnly, SameSite=Lax and Secure only over https`, `WSP-25 an expired session gets 401`, `WSP-26 sign-out revokes the session and clears the cookie`, `WSP-27 a session whose membership was removed gets 401`.

## 2. Database

- [x] 2.1 Add `packages/db/migrations/`NNNN_sessions.sql` (next free number on main at build time): `sessions` table, forced RLS, policies, grants and `session_lookup` (design, Data model). Check it with `node .factory/core/packs/node-postgres/rls-check.mjs packages/db/migrations`.

## 3. API

- [x] 3.1 Add `MeResponse` and `WorkspaceRole` to `packages/shared/src/index.ts`; make the capability re-export the shared `WorkspaceRole`.
- [x] 3.2 Add `apps/api/src/capabilities/workspaces/session.ts` (`signValue`, `verifySignedValue`, `createSession`, `requireSession`, `loadSessionConfig`) and `routes.ts` (`GET /me`, `POST /auth/sign-out`); export from `index.ts`.
- [x] 3.3 Mount the routes in `apps/api/src/app.ts` when `workspaces` deps are given; in `apps/api/src/main.ts` call `loadSessionConfig(process.env)` before `serve` and pass the pool.
- [x] 3.4 In `docker-compose.yml` give the `api` service `SESSION_SECRET: ${SESSION_SECRET:-mycrm-dev-only-session-secret-0000}` (at least 32 characters, same dev-only pattern as `POSTGRES_PASSWORD`) and `PUBLIC_URL: ${PUBLIC_URL:-http://localhost:8090}`, so the stack and the product check still start.

## 4. Finish

- [x] 4.1 Run `npm run check` and `npm run build`; fix every failure.
