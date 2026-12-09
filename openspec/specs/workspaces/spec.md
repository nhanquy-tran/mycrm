# workspaces Specification

## Purpose
Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## Requirements

### Requirement: WSP-01 Workspace tables with forced row-level security
The database SHALL have `workspaces`, `users` and `workspace_members` tables, each with row-level security enabled and forced, readable by the non-owner role `mycrm_app`. The role `mycrm_app` MUST NOT be a superuser, MUST NOT have `bypassrls`, and MUST NOT hold the insert, update, delete or truncate privilege on any of the three tables.

#### Scenario: WSP-01 migration creates the tables with forced row-level security
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `workspaces`, `users` and `workspace_members`
- **THEN** each has `relrowsecurity` and `relforcerowsecurity` true and `mycrm_app` has `select` on it

#### Scenario: WSP-01 mycrm_app is not a superuser, cannot bypass RLS and cannot write the tables
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_roles` for `mycrm_app` and `has_table_privilege('mycrm_app', <table>, <privilege>)` for `insert`, `update`, `delete` and `truncate` on `workspaces`, `users` and `workspace_members`
- **THEN** `rolsuper` and `rolbypassrls` are false and all twelve privilege checks are false

### Requirement: WSP-02 Membership roles and uniqueness
A membership MUST have role `admin`, `member` or `viewer`, and a user SHALL have at most one membership per workspace, enforced by the database.

#### Scenario: WSP-02 rejects a membership role other than admin, member or viewer
- **GIVEN** a workspace and a user
- **WHEN** the owner inserts a membership with role `owner`
- **THEN** the insert fails with a check violation

#### Scenario: WSP-02 rejects a second membership for the same user and workspace
- **GIVEN** a user who is a member of workspace A
- **WHEN** the owner inserts another membership for the same user and workspace A
- **THEN** the insert fails with a unique violation

### Requirement: WSP-03 Reads limited to the current workspace
Under `withWorkspace`, the app role SHALL see only the workspace whose id is the context and only that workspace's memberships. Every query of the API MUST run inside `withWorkspace` or `withAppRole`, as `mycrm_app`. Outside `context.ts`, no non-test file under `apps/api/src` or `apps/worker/src` MAY call a pool directly, switch the database role or set `app.workspace_id`, and only `main.ts` files MAY value-import `createPool` or `pg`; exceptions MUST be on the scan's allowlist.

#### Scenario: WSP-03 denies reads from another workspace
- **GIVEN** workspaces A and B, each with one member
- **WHEN** `withWorkspace(A)` selects all rows from `workspaces` and `workspace_members`
- **THEN** only workspace A and A's membership are returned

#### Scenario: WSP-03 queries inside the context helpers run as mycrm_app
- **GIVEN** a pool logged in as the database owner
- **WHEN** `withWorkspace(A)` and `withAppRole` each run `select current_user`
- **THEN** both return `mycrm_app`

#### Scenario: WSP-03 no API module queries the pool outside the context helpers
- **GIVEN** the non-test `.ts` and `.tsx` files under `apps/api/src` and `apps/worker/src`
- **WHEN** the test scans each file, case-insensitively, for `\b\w*(pool|db)\w*\s*\.\s*(query|connect)\s*(<[^>]*>)?\s*\(`, for a non-type import of `createPool` or any non-type import from `"pg"`, and for `reset role`, `set role`, `set local role`, `set session authorization` and `set_config('app.workspace_id'`
- **THEN** every hit is on the allowlist: pool calls and role or setting SQL only in `apps/api/src/capabilities/workspaces/context.ts`, imports only in `apps/api/src/main.ts`, `apps/worker/src/main.ts` and `context.ts`; any other hit fails the test with its file and rule

#### Scenario: WSP-03 the bypass scan flags each forbidden form
- **GIVEN** fixture source strings `pool.query<Row>("select 1")`, `ownerDb . connect()`, `import { createPool } from "@mycrm/db"`, `import pg from "pg"`, `client.query("RESET ROLE")`, `client.query("SET LOCAL ROLE mycrm_app")`, `client.query("select set_config('app.workspace_id', $1, false)")`, and the allowed `import type pg from "pg"` and `client.query("select 1")`
- **WHEN** the scan's matcher runs on each string as if it were a file outside the allowlist
- **THEN** each of the first seven is flagged with its rule and the two allowed strings are not flagged

### Requirement: WSP-04 App role cannot write tenancy rows
The app role MUST NOT insert, update or delete workspaces, users or memberships, including its own membership role.

#### Scenario: WSP-04 app role cannot insert or change memberships
- **GIVEN** workspaces A and B and a user who is a `viewer` in workspace A
- **WHEN** `withWorkspace(A)` separately runs an insert, an update and a delete on each of `workspaces`, `users` and `workspace_members` (the membership update sets that viewer's role to `admin`; the membership insert targets workspace B)
- **THEN** all nine statements fail with SQLSTATE `42501`, and as the owner the viewer's role is still `viewer` and the rows of A, B and the users are unchanged

### Requirement: WSP-05 No workspace context sees nothing
Without a workspace context the app role SHALL see no rows, and an unset or empty setting MUST NOT raise an error.

#### Scenario: WSP-05 no workspace context returns no rows
- **GIVEN** workspaces A and B with members
- **WHEN** `withAppRole` selects from `workspaces`, `users` and `workspace_members`, and again after `set_config('app.workspace_id', '', true)`
- **THEN** every select returns zero rows and none raises an error

### Requirement: WSP-06 Users visible through membership
A user SHALL be visible in a workspace context only when they are a member of that workspace.

#### Scenario: WSP-06 a user is visible only to workspaces they belong to
- **GIVEN** user U is a member of A and B, and user V only of B
- **WHEN** `withWorkspace(A)` selects from `users`
- **THEN** U is returned and V is not

### Requirement: WSP-07 Transaction-local context
The workspace id and role SHALL be set per transaction so they never carry over to the next use of a pooled connection, whether the previous use completed or failed.

#### Scenario: WSP-07 workspace context does not leak to the next use of a pooled connection
- **GIVEN** a pool with one connection
- **WHEN** `withWorkspace(A)` completes and a plain query then runs on the same pool
- **THEN** `current_setting('app.workspace_id', true)` is null or empty and `current_user` is not `mycrm_app`

#### Scenario: WSP-07 workspace context does not leak after the callback throws
- **GIVEN** a pool with one connection
- **WHEN** `withWorkspace(A)` runs a callback that executes a failing statement (`select 1/0`) and throws, and a plain query then runs on the same pool
- **THEN** `withWorkspace` rejects, and the plain query sees `current_setting('app.workspace_id', true)` null or empty and `current_user` not `mycrm_app`

### Requirement: WSP-08 Invalid workspace id rejected
`withWorkspace` MUST reject a workspace id that is not a uuid before taking a connection.

#### Scenario: WSP-08 rejects a workspace id that is not a uuid without querying
- **GIVEN** a pool whose `connect` is a spy
- **WHEN** `withWorkspace` is called with `not-a-uuid`
- **THEN** it rejects and `connect` was never called

### Requirement: WSP-09 Failures roll back and release
An error in the callback SHALL roll back the transaction, release the connection and rethrow. When the rollback succeeds the connection SHALL be released normally; when the rollback fails the connection MUST be released with the error so the pool destroys it and never hands it out again. A `commit` whose result command is `ROLLBACK` MUST be treated as a failure: the helper rejects and does not return the callback's result.

#### Scenario: WSP-09 an error inside the context rolls back and releases the connection
- **GIVEN** a fake client whose callback throws and whose `rollback` also throws
- **WHEN** `withWorkspace(A, fn)` runs
- **THEN** it rejects with the callback's error, `rollback` was attempted, `commit` was not sent, and `release` was called once with an `Error` argument

#### Scenario: WSP-09 a successful rollback releases the connection for reuse
- **GIVEN** a fake client whose callback throws and whose `rollback` succeeds
- **WHEN** `withWorkspace(A, fn)` runs
- **THEN** it rejects with the callback's error and `release` was called once with no argument

#### Scenario: WSP-09 a commit that reports ROLLBACK rejects
- **GIVEN** a fake client whose callback returns a value and whose `commit` resolves with `command: "ROLLBACK"`
- **WHEN** `withWorkspace(A, fn)` and `withAppRole(fn)` each run
- **THEN** each rejects with an error naming the rolled-back commit, does not resolve with the callback's value, and `release` was called once

### Requirement: WSP-20 Sessions isolated by workspace
The `sessions` table SHALL have forced row-level security so the app role sees only sessions of the context workspace, and none without a context.

#### Scenario: WSP-20 sessions are readable only in their own workspace
- **GIVEN** one session in workspace A and one in workspace B
- **WHEN** the workspace context for A selects all rows from `sessions`
- **THEN** only A's session is returned

#### Scenario: WSP-20 no workspace context sees no sessions
- **GIVEN** sessions in workspaces A and B
- **WHEN** an app-role transaction without a workspace context selects from `sessions`
- **THEN** zero rows are returned

### Requirement: WSP-21 Only a keyed hash is stored
Creating a session MUST store a keyed HMAC of the token and never the raw token.

#### Scenario: WSP-21 a new session stores a keyed hash, never the raw token
- **GIVEN** a member of workspace A
- **WHEN** `createSession` runs for them
- **THEN** the stored `token_hash` equals HMAC-SHA256 of the token with `SESSION_SECRET`, no column contains the raw token, and `expires_at` is 168 hours after `created_at`

### Requirement: WSP-22 Signed cookie checked before lookup
A session cookie whose signature does not verify SHALL be refused with 401 without a database call.

#### Scenario: WSP-22 a cookie with a tampered signature gets 401 without a database lookup
- **GIVEN** a valid session cookie with one character of its signature changed, and a pool whose `connect` is a spy
- **WHEN** it calls `GET /me`
- **THEN** the response is 401 `{"error":"unauthenticated"}` and `connect` was never called

### Requirement: WSP-23 Valid session admits the request
A live session cookie SHALL admit the request and `GET /me` SHALL return the user, workspace and role. The session cookie MUST be HttpOnly, `SameSite=Lax`, `Path=/`, and Secure when `PUBLIC_URL` starts with `https://`.

#### Scenario: WSP-23 the session cookie is HttpOnly, SameSite=Lax and Secure only over https
- **GIVEN** a session config from `PUBLIC_URL` `https://crm.example.test`, and one from `http://localhost:8090`
- **WHEN** `createSession` runs with each
- **THEN** both cookies are `mycrm_session` with HttpOnly, `SameSite=Lax`, `Path=/` and `Max-Age=604800`; only the https one has Secure

#### Scenario: WSP-23 a valid session cookie reaches GET /me with the user, workspace and role
- **GIVEN** a `member` of workspace A with a session created by `createSession`
- **WHEN** they call `GET /me` with the cookie
- **THEN** the response is 200 with their id, email, display name, workspace A's id and name, and role `member`

### Requirement: WSP-24 Missing session refused
A request to a session-protected route without a session cookie MUST get 401.

#### Scenario: WSP-24 a request without a session cookie gets 401
- **GIVEN** no cookie
- **WHEN** the client calls `GET /me`
- **THEN** the response is 401 `{"error":"unauthenticated"}`

### Requirement: WSP-25 Sessions expire
A session past its `expires_at` MUST NOT admit a request.

#### Scenario: WSP-25 an expired session gets 401
- **GIVEN** a session whose `expires_at` the owner has set to one minute ago
- **WHEN** its cookie calls `GET /me`
- **THEN** the response is 401

### Requirement: WSP-26 Sign-out revokes the session
`POST /auth/sign-out` SHALL revoke the current session, clear the cookie and answer 204.

#### Scenario: WSP-26 sign-out revokes the session and clears the cookie
- **GIVEN** a signed-in member
- **WHEN** they call `POST /auth/sign-out` and then `GET /me` with the old cookie
- **THEN** sign-out answers 204 with a `mycrm_session` cookie of `Max-Age=0`, `revoked_at` is set, and `GET /me` answers 401

### Requirement: WSP-27 Removed member loses access
A session MUST stop admitting requests once its user is no longer a member of its workspace.

#### Scenario: WSP-27 a session whose membership was removed gets 401
- **GIVEN** a signed-in member whose membership the owner then deletes
- **WHEN** their cookie calls `GET /me`
- **THEN** the response is 401

### Requirement: WSP-28 Store failure fails closed
If the database fails during session lookup the API SHALL answer 503 and MUST NOT run the handler.

#### Scenario: WSP-28 a database failure during session lookup answers 503 and never admits
- **GIVEN** a correctly signed cookie and a pool whose `connect` rejects
- **WHEN** it calls `GET /me`
- **THEN** the response is 503 `{"error":"unavailable"}` and the route handler did not run

### Requirement: WSP-29 Strong session secret required
The API MUST refuse to start when `SESSION_SECRET` is missing or shorter than 32 characters.

#### Scenario: WSP-29 the API refuses to start without a SESSION_SECRET of at least 32 characters
- **GIVEN** an environment without `SESSION_SECRET`, and one with a 31-character value
- **WHEN** `loadSessionConfig` reads each
- **THEN** both throw, and a 32-character value returns a config with a 168-hour lifetime
