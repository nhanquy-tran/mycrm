# Design: role checks in API middleware

Builds on #2 (`workspace_members.role` in `admin | member | viewer`, `WorkspaceRole`), #3 (Google routes) and #4 (`requireSession`, which looks up the session and the member's role with `session_lookup` on every request and sets the session context).

## Decisions a builder could get wrong

- Hono sees paths without `/api` (nginx and the Vite proxy strip it). The middleware is mounted once in `createApp` with `app.use("*", ...)` before any route, so a new route is covered without opting in.
- Public allowlist, exact method and path: `GET /healthz`, `GET /readyz`, `GET /auth/google/start`, `GET /auth/google/callback`, `POST /auth/sign-out` (sign-out answers 204 without a session, per #4). Every other request runs `requireSession`, then the role check. The allowlist is one exported constant; the WSP-54 test asserts its exact contents, so a later change that adds an entry also extends that test where review sees it.
- Default by method: reads need `viewer`, writes need `member`. `requireRole` is a per-route middleware that can only raise the bar; `requireRole('viewer')` on a `POST` throws when the app is created, naming the route.
- How creation knows: `requireRole(role)` returns a middleware that carries its role as a property. At the end of `createApp`, after every route is registered, a check walks `app.routes` (Hono lists method, path and handler for each registration), finds handlers that carry a role, and throws `requireRole('<role>') is below the <method> default on <METHOD> <path>` when the role is lower than the method default. At request time the global check uses the method default; `requireRole` then checks its own role, so a route without a declaration still gets the default.
- Allowlist matching uses `c.req.method` and `c.req.path` exactly (no prefix, no trailing slash variant). Anything that does not match, including `HEAD /healthz`, goes through the session check: unknown means closed.
- The role is read from the session context set by `requireSession` (a database read per request through `session_lookup`); it is never read from the cookie.
- An unknown role string denies with 403; there is no fallback role.
- The existing health tests create the app without workspace deps; then only the public routes exist and nothing else is mounted, as #4 already does.

## Changes to earlier code

- `apps/api/src/app.ts` (#4 wiring): when `workspaces` deps are given, register `app.use("*", sessionAndRole)` before the health routes and every other route; `sessionAndRole` skips allowlisted requests, otherwise runs `requireSession` (unchanged from #4) and then the method-default role check. When `workspaces` deps are absent nothing new is mounted and the existing health tests stay as they are.
- #4 `routes.ts`: `GET /me` drops its own `requireSession`; the global middleware sets the same session context, so #4's WSP-22 to WSP-28 tests pass unchanged. `POST /auth/sign-out` is allowlisted and keeps reading the cookie itself, as in #4.
- #3 `google.ts`: no code change; both routes are allowlisted.
- `requireSession`, `session_lookup` and the session context type are not changed.

## Data model

None. No table, column, grant or migration; the role comes from `session_lookup` of #4.

## Access

- Read: one `session_lookup` per request (from #4); this change reads nothing else.
- Write: none.
- Filter: `session_lookup` returns only a live session joined to the member's current membership.
- Volume: at most one row per request.
- Access columns: `workspace_members.role` decides access; `mycrm_app` has no update grant on it (#2), and this change adds no way to edit it.

## Contracts

- Error bodies: 401 `{ "error": "unauthenticated" }` (from #4), 403 `{ "error": "forbidden" }`.
- Capability index exports `requireRole`, `roleAllows` and the public allowlist constant; other capabilities import only from the index.

## Failure modes

- No or invalid session, removed member: 401 from `requireSession`, handler not run.
- Database error in the session lookup: 503 from `requireSession`, handler not run.
- Role value outside the three (bad data): 403, handler not run.
- A route declared below its method default: app creation throws, so tests fail before deploy.

## Alternatives

- Per-route opt-in middleware: simpler, but a forgotten declaration leaves a write route open to viewers. The global default fails closed.
- Role in the signed cookie: saves nothing here (the session lookup already reads it) and would keep a demoted user's rights until expiry.
- Role-aware RLS policies (viewers without insert or update): stronger, but every table would need them; left as an option for the admission function.

## ADR impact

- Follows ADR-0005: `roleAllows` is the role part of the one admission function; token scopes and autonomy levels come later.
- No new ADR.
