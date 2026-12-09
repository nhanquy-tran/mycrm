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

### Requirement: WSP-10 Sign-in starts with PKCE, state and nonce
`GET /auth/google/start` SHALL redirect to Google's authorize endpoint with an S256 code challenge, a fresh state and nonce, and the fixed redirect URL, and SHALL keep the verifier, state and nonce only in a signed, HttpOnly, 10-minute cookie.

#### Scenario: WSP-10 start redirects to Google with S256 code challenge, state and nonce and sets a signed transient cookie
- **GIVEN** Google config with `PUBLIC_URL` `http://localhost:8090`
- **WHEN** the client calls `GET /auth/google/start`
- **THEN** the response is 302 to `https://accounts.google.com/o/oauth2/v2/auth` with `redirect_uri=http://localhost:8090/api/auth/google/callback`, `scope=openid email profile`, `code_challenge_method=S256`, a `code_challenge` equal to the SHA-256 of the cookie's verifier, and `state` and `nonce` equal to the cookie's; the `mycrm_oauth` cookie is HttpOnly with `Max-Age=600` and its signature verifies

### Requirement: WSP-11 Sign-in off without config
When Google config is missing, both Google routes MUST answer 503 and never redirect to Google.

#### Scenario: WSP-11 start answers 503 when Google sign-in is not configured
- **GIVEN** an environment without `GOOGLE_CLIENT_SECRET`
- **WHEN** the client calls `GET /auth/google/start`
- **THEN** `loadGoogleConfig` returns null and the response is 503 `{"error":"sign_in_unavailable"}`

### Requirement: WSP-12 Callback checks state before any token exchange
The callback MUST reject a missing, forged or expired transient cookie, a state mismatch or an error from Google before calling the token endpoint, and SHALL redirect to `/sign-in?error=<code>` without a session.

#### Scenario: WSP-12 a callback with a wrong state or a missing, tampered or expired transient cookie is rejected without a token exchange
- **GIVEN** a fake token endpoint and a callback with a `code`
- **WHEN** it arrives with a valid `mycrm_oauth` cookie but a different `state`, then with matching `state` and no `mycrm_oauth` cookie, then with the cookie's signature changed, then with its `exp` in the past
- **THEN** each response is 302 to `/sign-in?error=invalid_request`, the token endpoint was not called, no `mycrm_session` cookie is set and `mycrm_oauth` is cleared

#### Scenario: WSP-12 a callback with an error from Google redirects to sign-in as cancelled
- **GIVEN** a valid `mycrm_oauth` cookie
- **WHEN** the callback arrives with `error=access_denied`
- **THEN** the response is 302 to `/sign-in?error=cancelled` and the token endpoint was not called

### Requirement: WSP-13 ID token verified
The ID token MUST be signed with RS256 by a key in Google's key set, and its issuer, audience, expiry and nonce MUST match; otherwise sign-in SHALL fail with `invalid_token`.

#### Scenario: WSP-13 an ID token with the wrong audience, issuer, nonce, signer or an expired time is rejected
- **GIVEN** a test key set and ID tokens that each break one rule: audience, issuer, nonce, expired `exp`, signed by a key not in the set
- **WHEN** `verifyGoogleIdToken` checks each, and the callback receives each from the fake token endpoint
- **THEN** every check rejects, every callback redirects to `/sign-in?error=invalid_token` and no user is created

### Requirement: WSP-14 Verified email required
Sign-in MUST be refused when the ID token's `email_verified` is not `true`.

#### Scenario: WSP-14 an unverified Google email is rejected
- **GIVEN** a valid ID token with `email_verified` false
- **WHEN** the callback receives it
- **THEN** the response is 302 to `/sign-in?error=email_unverified` and no user is created

### Requirement: WSP-15 First sign-in creates user and workspace
A first sign-in SHALL create the user, the Google identity, a new workspace and an `admin` membership; the app role MUST NOT read or write identities directly. The workspace SHALL be named after the trimmed display name, or the email's local part when the trimmed name is empty.

#### Scenario: WSP-15 first sign-in creates the user, a workspace and an admin membership
- **GIVEN** a Google subject never seen before, with name `Ana Lee`, and a second new subject with name `"   "` and email `bo@example.com`
- **WHEN** `sign_in_with_identity` runs as `mycrm_app` for each
- **THEN** one user, one identity, a workspace named `Ana Lee's workspace` and an `admin` membership exist for the first, and the returned ids match them; the second gets a workspace named `bo's workspace` and a null display name

#### Scenario: WSP-15 the app role cannot read or write identities
- **GIVEN** an identity for a member of workspace A
- **WHEN** a workspace context for A selects from and inserts into `user_identities`
- **THEN** both fail with a permission error

### Requirement: WSP-16 Returning user reuses their workspace
A returning sign-in SHALL return the existing user and their earliest workspace without creating new rows.

#### Scenario: WSP-16 a returning user signs in to their existing workspace without a new one
- **GIVEN** a user who signed in before and is a member of workspace A
- **WHEN** `sign_in_with_identity` runs again for the same subject
- **THEN** it returns that user and workspace A, and the counts of users, workspaces and memberships are unchanged

### Requirement: WSP-17 Concurrent first sign-ins are safe
Concurrent first sign-ins for one Google account MUST result in exactly one user and one workspace, enforced in the database.

#### Scenario: WSP-17 two concurrent first sign-ins for one Google account create one user and one workspace
- **GIVEN** a new Google subject and two separate connections
- **WHEN** both call `sign_in_with_identity` for that subject at the same time
- **THEN** both return the same user and workspace, and exactly one identity, one workspace and one membership exist for it

### Requirement: WSP-18 Successful callback signs the user in
A callback that passes every check SHALL create a session, set the session cookie, revoke a session the browser already had, and redirect to the app.

#### Scenario: WSP-18 a successful callback sets a session cookie and redirects to the app
- **GIVEN** a valid transient cookie, matching state, a fake token endpoint returning a valid ID token, and an existing `mycrm_session` cookie for an earlier session of the same user
- **WHEN** the callback runs
- **THEN** the response is 302 to `http://localhost:8090/`, a new `mycrm_session` cookie admits `GET /me`, and the earlier session has `revoked_at` set

### Requirement: WSP-19 Provider and database failures fail closed
A Google or database failure during the callback SHALL redirect to `/sign-in` with an error code and MUST NOT set a session cookie.

#### Scenario: WSP-19 a Google or database failure redirects to the sign-in page with an error and sets no session
- **GIVEN** a valid transient cookie and matching state
- **WHEN** the fake token endpoint answers 500, then times out, then answers 200 without an `id_token`, then the key set cannot be fetched, and separately the pool fails during `sign_in_with_identity`
- **THEN** the first four redirect to `/sign-in?error=provider_error`, the last to `/sign-in?error=unavailable`, and none sets `mycrm_session`

### Requirement: WSP-30 Unauthenticated visitors go to sign-in
When `/api/me` answers 401, the shell MUST navigate to `/sign-in` and MUST NOT render workspace content.

#### Scenario: WSP-30 an unauthenticated visit to / goes to /sign-in
- **GIVEN** an API client whose `me()` resolves unauthenticated
- **WHEN** `Root` renders at `/`
- **THEN** `navigate` is called with `/sign-in` and no header or workspace name is rendered

### Requirement: WSP-31 Sign-in page starts Google sign-in
The sign-in page SHALL show the product name and a "Sign in with Google" link to `/api/auth/google/start`.

#### Scenario: WSP-31 the sign-in page links to /api/auth/google/start
- **GIVEN** the path `/sign-in` with no query
- **WHEN** `Root` renders
- **THEN** the heading `mycrm` and a link named "Sign in with Google" with `href` `/api/auth/google/start` are shown, and no alert is shown

### Requirement: WSP-32 Sign-in errors explained
The sign-in page SHALL show a fixed message for each known `error` code and a generic message for any other value, and MUST NOT render the raw parameter.

#### Scenario: WSP-32 the sign-in page shows a message for a known error code and a generic one for an unknown code
- **GIVEN** the path `/sign-in?error=email_unverified`, and separately `/sign-in?error=<b>x</b>`
- **WHEN** `Root` renders each
- **THEN** the first shows the alert "Your Google email address is not verified." and the second "Sign-in failed. Please try again." without the text `<b>x</b>`

### Requirement: WSP-33 Header shows workspace, person and role
For a signed-in person the shell SHALL show a header with the workspace name, their display name (or email when it is null) and their role label, and the home section at `/` SHALL be the morning brief (BRF-10).

#### Scenario: WSP-33 a signed-in user sees the workspace name, their name and role in the header
- **GIVEN** `me()` resolves with workspace `Acme`, display name null, email `ana@acme.test` and role `viewer`
- **WHEN** `Root` renders at `/`
- **THEN** the header shows `Acme`, `ana@acme.test` and `Viewer`, and the home section shows the brief heading "Today"
- Test: `apps/web/src/Root.test.tsx`

### Requirement: WSP-34 Sign-out
The sign-out button SHALL call `POST /api/auth/sign-out` and, on success, navigate to `/sign-in`.

#### Scenario: WSP-34 sign-out posts to /api/auth/sign-out and goes to /sign-in
- **GIVEN** a signed-in shell and `signOut()` resolving true
- **WHEN** the person clicks "Sign out"
- **THEN** `signOut` was called once and `navigate` is called with `/sign-in`

### Requirement: WSP-35 Failed sign-out is visible
If sign-out fails the shell MUST say so and MUST NOT navigate away as if signed out.

#### Scenario: WSP-35 a failed sign-out shows an error and stays signed in
- **GIVEN** a signed-in shell and `signOut()` resolving false
- **WHEN** the person clicks "Sign out"
- **THEN** the alert "Sign-out failed. Please try again." is shown, the header stays, and `navigate` was not called

### Requirement: WSP-36 API failure fails closed
When `/api/me` fails for any reason other than 401, the shell SHALL show a retry message and MUST NOT render workspace content.

#### Scenario: WSP-36 when /api/me fails the shell shows a retry message and no workspace content
- **GIVEN** `me()` resolves error once, then ok for workspace `Acme`
- **WHEN** `Root` renders at `/` and the person clicks "Retry"
- **THEN** first "We can't reach mycrm right now." is shown with no header, and after Retry the header shows `Acme`

### Requirement: WSP-37 Nothing shown while loading
Until `/api/me` answers, the shell MUST show only a loading state.

#### Scenario: WSP-37 the shell shows only a loading state until /api/me answers
- **GIVEN** `me()` returns a promise that has not resolved
- **WHEN** `Root` renders at `/`
- **THEN** "Loading…" is shown and no header, workspace name or sign-out button is rendered

### Requirement: WSP-38 Unknown paths
An unknown path SHALL show a not-found message with a link to `/`.

#### Scenario: WSP-38 an unknown path shows a not-found page with a link home
- **GIVEN** the path `/nowhere`
- **WHEN** `Root` renders
- **THEN** "Page not found" and a link with `href` `/` are shown, and `me()` was not called

### Requirement: WSP-39 API client maps responses
`createApiClient` SHALL map `/api/me` 200 to ok, 401 to unauthenticated and every other outcome, including a network error, to error without throwing, and `signOut` SHALL succeed only on 204.

#### Scenario: WSP-39 the API client maps /api/me and sign-out responses
- **GIVEN** a fake fetch answering 200 with a `MeResponse`, then 401, then 503, then rejecting; and for sign-out 204, then 503
- **WHEN** `me()` and `signOut()` are called for each
- **THEN** `me()` resolves ok, unauthenticated, error, error; `signOut()` resolves true, then false; every call used `credentials: "same-origin"` and sign-out used `POST /api/auth/sign-out`

### Requirement: WSP-50 Viewers are read-only on every API route
The API SHALL run the session and role check on every route not on the public allowlist. By default `GET`, `HEAD` and `OPTIONS` MUST need at least `viewer` and every other method MUST need at least `member`, without the route declaring anything.

#### Scenario: WSP-50 viewer write is refused before the handler runs
- **GIVEN** a viewer with a valid session and a `POST` route that declares no role
- **WHEN** the viewer calls it
- **THEN** the response is 403 and the handler did not run

#### Scenario: WSP-50 viewer can read
- **GIVEN** a viewer with a valid session and a `GET` route that declares no role
- **WHEN** the viewer calls it
- **THEN** the response is 200 and the handler sees role `viewer` and the session's workspace

### Requirement: WSP-51 Routes can require a higher role
Roles SHALL be ordered `admin` > `member` > `viewer`. A route MAY require a higher role than its method default and MUST NOT lower it; declaring a lower role MUST fail when the app is created.

#### Scenario: WSP-51 admin route admits admins only
- **GIVEN** a `POST` route with `requireRole('admin')`
- **WHEN** an admin, a member and a viewer call it
- **THEN** the admin gets 200, the member and the viewer get 403

#### Scenario: WSP-51 declaring a role below the default fails at app creation
- **GIVEN** a `DELETE` route declared with `requireRole('viewer')`
- **WHEN** the app is created
- **THEN** creation throws an error that names the route

### Requirement: WSP-52 The role is read from the database on each request
The role check MUST use the role from the session lookup of the current request, never a value stored in the cookie.

#### Scenario: WSP-52 a demoted member loses write access on the next request
- **GIVEN** a member with a valid session whose membership is changed to `viewer` in the database
- **WHEN** they send a `POST` with the same cookie
- **THEN** the response is 403

### Requirement: WSP-53 Role checks fail closed
A role value outside `admin`, `member` and `viewer` MUST be refused with 403, and a request to an unlisted route without a session MUST be refused with 401. The handler MUST NOT run in either case.

#### Scenario: WSP-53 unknown role is refused
- **GIVEN** a session context whose role is `owner`
- **WHEN** it calls a `GET` route
- **THEN** the response is 403 and the handler did not run

#### Scenario: WSP-53 a new route without a session gets 401
- **GIVEN** a `GET /widgets` route added without any middleware of its own
- **WHEN** it is called without a session cookie
- **THEN** the response is 401 and the handler did not run

### Requirement: WSP-54 The public allowlist is explicit
Only routes on the public allowlist SHALL skip the session and role check, each listed as an exact method and path.

#### Scenario: WSP-54 the allowlist holds exactly the reviewed routes
- **GIVEN** the exported public allowlist
- **WHEN** the test reads it
- **THEN** it is exactly `GET /healthz`, `GET /readyz`, `GET /auth/google/start`, `GET /auth/google/callback` and `POST /auth/sign-out`

### Requirement: WSP-60 The harness finds every tenant table from the catalog
The isolation harness SHALL list every base table in the checked schema that has a `workspace_id` column by reading the Postgres catalog. Every tenant table MUST have a row fixture; a table without one MUST fail the harness with its name.

#### Scenario: WSP-60 a new tenant table without a fixture fails the harness
- **GIVEN** a scratch schema with a table `widgets (id uuid, workspace_id uuid)` that has RLS and policies but no fixture
- **WHEN** the harness runs on that schema
- **THEN** it reports "no fixture for widgets"

### Requirement: WSP-61 Tenant tables force row-level security for a non-owner app role
Every tenant table MUST have row-level security enabled and forced, and a policy for each command (select, insert, update, delete) that `mycrm_app` is granted. `mycrm_app` MUST NOT own any tenant table, be a superuser or have `bypassrls`.

#### Scenario: WSP-61 missing force or missing policy is reported
- **GIVEN** a scratch table with RLS enabled but not forced, and another where `mycrm_app` has a delete grant but no delete policy
- **WHEN** the harness runs on the scratch schema
- **THEN** it reports "rls not forced" for the first and "no delete policy" for the second

#### Scenario: WSP-61 an app role that owns a table is reported
- **GIVEN** a scratch tenant table owned by `mycrm_app`
- **WHEN** the harness runs on the scratch schema
- **THEN** it reports that `mycrm_app` owns that table

### Requirement: WSP-62 Cross-workspace reads return nothing
As the app role with `app.workspace_id` set to workspace A, a select on any tenant table MUST return no row of workspace B, even when filtering on B's id.

#### Scenario: WSP-62 workspace A cannot read workspace B rows
- **GIVEN** a fixture row for workspace A and one for workspace B in every tenant table of `public`
- **WHEN** the harness selects `where workspace_id = B` as the app role in workspace A
- **THEN** every table returns zero rows

### Requirement: WSP-63 Cross-workspace inserts fail
As the app role in workspace A, an insert of a row with `workspace_id` B MUST fail on every tenant table.

#### Scenario: WSP-63 inserting a row for workspace B is denied
- **GIVEN** the app role in workspace A
- **WHEN** the harness inserts a copy of B's fixture row with `workspace_id` B into each tenant table
- **THEN** every insert fails with SQLSTATE 42501

### Requirement: WSP-64 Cross-workspace updates, moves and deletes change nothing
As the app role in workspace A, updates and deletes of workspace B rows MUST affect no row, and moving an A row to workspace B MUST be denied.

#### Scenario: WSP-64 update and delete of B rows affect nothing
- **GIVEN** fixture rows for A and B in every tenant table
- **WHEN** the app role in workspace A updates and deletes `where workspace_id = B`
- **THEN** each statement affects zero rows or is denied with 42501, and B's rows are unchanged when read as the owner

#### Scenario: WSP-64 moving a row to another workspace is denied
- **GIVEN** a fixture row of workspace A
- **WHEN** the app role in workspace A updates its `workspace_id` to B
- **THEN** the update affects zero rows or fails with 42501 on every tenant table

### Requirement: WSP-65 No workspace set means nothing visible
As the app role with `app.workspace_id` unset or empty, every tenant table MUST return zero rows without raising an error.

#### Scenario: WSP-65 unset and empty workspace see nothing
- **GIVEN** fixture rows for A and B
- **WHEN** the app role counts rows of each tenant table with no `app.workspace_id`, then with it set to `''`
- **THEN** every count is 0 and no statement errors

### Requirement: WSP-66 Tables without a workspace need a reason
Every base table in `public` without `workspace_id` MUST be on the harness allowlist with a written reason; any other such table MUST fail the harness.

#### Scenario: WSP-66 an unlisted table without workspace_id fails
- **GIVEN** a scratch table `notes (id uuid, body text)` not on the allowlist
- **WHEN** the harness runs on the scratch schema
- **THEN** it reports "no workspace_id and not allowlisted: notes"

### Requirement: WSP-67 The harness runs in CI and never skips there
The isolation suite SHALL run in CI against the Postgres service. When `CI` is set and `DATABASE_URL` is missing, the suite MUST fail instead of skipping.

#### Scenario: WSP-67 missing database in CI fails the suite
- **GIVEN** `CI=true` and no `DATABASE_URL`
- **WHEN** the isolation suite's setup runs
- **THEN** it throws "DATABASE_URL is required in CI"

### Requirement: WSP-40 Admins create single-use invitation links
An admin SHALL create an invitation for an email and a role of `admin`, `member` or `viewer`. The API MUST return the link once and MUST store only a keyed HMAC of the token. Members and viewers MUST NOT create invitations.

#### Scenario: WSP-40 admin creates an invitation and only the hash is stored
- **GIVEN** an admin of workspace A
- **WHEN** they post `{ email: "Sam@Example.com", role: "member" }` to `/invitations`
- **THEN** the response is 201 with a link containing a token, the row has email `sam@example.com`, role `member`, `expires_at` 7 days after `created_at`, and no column contains the token

#### Scenario: WSP-40 member cannot invite and unknown roles are rejected
- **GIVEN** a member and an admin of workspace A
- **WHEN** the member posts an invitation, and the admin posts one with role `owner`
- **THEN** the member gets 403, the admin gets 400, and no invitation row exists

### Requirement: WSP-41 Accepting adds the membership once
A person who signs in with Google from an invitation link, with a verified email equal to the invited email, SHALL become a member with the invited role and be signed into that workspace. An invitation MUST work once.

#### Scenario: WSP-41 a new person accepts and gets the invited role
- **GIVEN** a pending viewer invitation for `sam@example.com` in workspace A and no user for Sam
- **WHEN** Sam signs in with Google as `sam@example.com` from the link
- **THEN** Sam has a viewer membership in A and no workspace of their own, the invitation has `accepted_at` and `accepted_by` set, and the session is for workspace A

#### Scenario: WSP-41 a used link is refused
- **GIVEN** an invitation that Sam already accepted
- **WHEN** the same link is used again, by Sam or by anyone else
- **THEN** sign-in ends at `/sign-in?error=invite_invalid` and no second membership exists

### Requirement: WSP-42 Expired and revoked links are refused
An invitation MUST be refused after its 7-day expiry or after an admin revoked it, with the same answer as an unknown link.

#### Scenario: WSP-42 expired or revoked link is refused like an unknown one
- **GIVEN** one invitation whose `expires_at` has passed and one an admin revoked with `DELETE /invitations/:id`
- **WHEN** the invitee signs in from either link
- **THEN** both end at `/sign-in?error=invite_invalid`, the same as a made-up token, and no membership is created

#### Scenario: WSP-42 a malformed invite parameter is refused before Google
- **GIVEN** Google sign-in is configured
- **WHEN** the client calls `GET /auth/google/start?invite=not-a-uuid.x!y`
- **THEN** the response is 302 to `/sign-in?error=invite_invalid`, no redirect to Google is made and no `mycrm_oauth` cookie is set

### Requirement: WSP-43 The verified email must match the invitation
Acceptance MUST be refused when the verified Google email differs from the invited email, and the invitation MUST stay usable by the right person.

#### Scenario: WSP-43 forwarded link is refused for another email
- **GIVEN** a pending invitation for `sam@example.com`
- **WHEN** Kim signs in from the link as `kim@example.com`
- **THEN** sign-in ends at `/sign-in?error=invite_email_mismatch`, Kim has no membership in A and no session, and the invitation is still pending

### Requirement: WSP-44 One pending invitation per email
A workspace SHALL have at most one pending invitation per email, enforced by a unique index. Inviting an email again MUST revoke its earlier pending link.

#### Scenario: WSP-44 re-inviting revokes the earlier link
- **GIVEN** a pending invitation for `sam@example.com` with link L1
- **WHEN** an admin invites `sam@example.com` again and gets link L2
- **THEN** L1 is refused with `invite_invalid` and L2 can be accepted

#### Scenario: WSP-44 two concurrent invitations leave one pending
- **GIVEN** no invitation for `sam@example.com` in workspace A
- **WHEN** two pending invitations for that email are inserted in concurrent transactions
- **THEN** exactly one commits and the other fails on the unique index

### Requirement: WSP-45 Invitations are limited to their workspace
The `invitations` table MUST have forced row-level security limited to `app.workspace_id`, and `mycrm_app` MUST NOT be able to change `workspace_id`, `role`, `email`, `token_hash` or `accepted_at`.

#### Scenario: WSP-45 another workspace cannot see or change invitations
- **GIVEN** invitations in workspaces A and B
- **WHEN** `mycrm_app` in workspace B selects A's invitation, sets its `revoked_at`, and sets its `role`
- **THEN** it sees no row of A, the revoke changes nothing, and the role update is denied with 42501

#### Scenario: WSP-45 no workspace set sees no invitations
- **GIVEN** invitations in workspace A
- **WHEN** `mycrm_app` selects from `invitations` without `app.workspace_id`
- **THEN** it gets zero rows and no error

### Requirement: WSP-46 Acceptance fails closed
If the database fails while accepting, sign-in MUST end without a session, MUST NOT add a membership and MUST leave the invitation pending.

#### Scenario: WSP-46 accept fails and the invitation stays pending
- **GIVEN** a pending invitation and an `accept_invitation` call that throws
- **WHEN** the invitee signs in from the link
- **THEN** sign-in ends at `/sign-in?error=unavailable` with no session cookie, there is no membership, and `accepted_at` is null

### Requirement: WSP-70 The server mode comes from MYCRM_MODE
The API SHALL read `MYCRM_MODE` at start-up: `single` or `multi`, and `multi` when unset. Any other value MUST stop the API before it accepts requests.

#### Scenario: WSP-70 unset mode is multi
- **GIVEN** `MYCRM_MODE` is not set
- **WHEN** the mode is read
- **THEN** it is `multi`

#### Scenario: WSP-70 an unknown mode stops start-up
- **GIVEN** `MYCRM_MODE=solo`
- **WHEN** the mode is read at start-up
- **THEN** it throws "MYCRM_MODE must be single or multi"

### Requirement: WSP-71 Multi mode gives every new sign-up a workspace
In `multi` mode every new user who signs up SHALL get their own workspace as admin, as in #3.

#### Scenario: WSP-71 two new users in multi mode get two workspaces
- **GIVEN** `app.mode` set to `multi` and one existing workspace
- **WHEN** two new Google identities call `sign_in_with_identity`
- **THEN** the workspace count has grown by two and each new user is admin of their own new workspace

### Requirement: WSP-72 Single mode: the first sign-up owns the only workspace
In `single` mode the first user to sign up SHALL create the server's only workspace and become its admin. Concurrent first sign-ups MUST create exactly one workspace.

#### Scenario: WSP-72 first sign-up owns the workspace
- **GIVEN** `app.mode` set to `single` and no workspace
- **WHEN** a new identity calls `sign_in_with_identity`
- **THEN** one workspace exists and the user is its admin

#### Scenario: WSP-72 two simultaneous first sign-ups create one workspace
- **GIVEN** `app.mode` set to `single` and no workspace
- **WHEN** two new identities call `sign_in_with_identity` in concurrent transactions
- **THEN** exactly one workspace exists, one user is its admin, and the other call fails with `signups_closed` and leaves no user

### Requirement: WSP-73 Single mode closes sign-ups after the first
In `single` mode, once a workspace exists, sign-in by a person without a membership MUST be refused with `signups_closed` and MUST create no user, identity, workspace or session. Members and people with a valid invitation link MUST still get in.

#### Scenario: WSP-73 a stranger is refused and nothing is created
- **GIVEN** `app.mode` set to `single` and one workspace
- **WHEN** a new Google identity calls `sign_in_with_identity` as `mycrm_app`
- **THEN** the call fails with `signups_closed` and the counts of users, identities, workspaces, memberships and sessions are unchanged

#### Scenario: WSP-73 the callback sets the mode and turns closed sign-ups into a redirect
- **GIVEN** an app created with mode `single`, a fake Google returning a valid ID token, and a pool that records its queries and raises `signups_closed` from `sign_in_with_identity`
- **WHEN** the callback runs
- **THEN** `set_config('app.mode', 'single', true)` ran in the same transaction before `sign_in_with_identity`, the response is 302 to `/sign-in?error=signups_closed`, and no `mycrm_session` cookie is set

#### Scenario: WSP-73 a removed member cannot open a new workspace
- **GIVEN** `single` mode, one workspace, and a user whose only membership was deleted
- **WHEN** they sign in again with the same Google identity
- **THEN** the call fails with `signups_closed` and the workspace count is still 1

#### Scenario: WSP-73 members and invitees still get in
- **GIVEN** `single` mode, one workspace, an existing member and a pending invitation for a new person
- **WHEN** the member signs in, and the new person signs in from the invitation link
- **THEN** the member gets a session in the workspace and the new person becomes a member with the invited role

### Requirement: WSP-74 The sign-in page explains closed sign-ups
The sign-in page SHALL show "Sign-ups are closed on this server. Ask your admin for an invitation link." when the error code is `signups_closed`.

#### Scenario: WSP-74 closed message is shown
- **GIVEN** the sign-in page opened at `/sign-in?error=signups_closed`
- **WHEN** it renders
- **THEN** it shows the closed message and the "Sign in with Google" link

### Requirement: WSP-75 Docker Compose runs a single workspace by default
The self-hosted `docker-compose.yml` SHALL pass `MYCRM_MODE` to the api service with the default `single`.

#### Scenario: WSP-75 compose defaults the api to single mode
- **GIVEN** `docker-compose.yml`
- **WHEN** the test parses it
- **THEN** the api service environment has `MYCRM_MODE` equal to `${MYCRM_MODE:-single}`

### Requirement: WSP-76 An unset mode refuses sign-in
`sign_in_with_identity` MUST raise `mode_not_set` when the transaction-local setting `app.mode` is unset, empty or not `single` or `multi`, before it reads or writes any row, so a caller that forgets the mode cannot open sign-ups.

#### Scenario: WSP-76 an unset mode refuses sign-in and creates nothing
- **GIVEN** one workspace with a member M, and no `app.mode` set in the transaction
- **WHEN** a new Google identity calls `sign_in_with_identity` as `mycrm_app`, and M's identity calls it the same way
- **THEN** both calls fail with `mode_not_set` and the counts of users, identities, workspaces, memberships and sessions are unchanged

### Requirement: WSP-80 Every write on a workspace table is audited
Every insert, update and delete on an audited table SHALL write one `audit_events` row in the same transaction with the workspace, actor kind, actor id, operation, table, row id and changed column names.

#### Scenario: WSP-80 an update records the actor and changed columns
- **GIVEN** an admin of workspace A acting as person P through the workspace helper
- **WHEN** they revoke an invitation
- **THEN** one event exists in A with actor `person` P, operation `update`, table `invitations`, the invitation id and changed columns `["revoked_at"]`

#### Scenario: WSP-80 inserts and deletes are recorded
- **GIVEN** the owner role inserts and then deletes a `workspace_members` row with actor `system` set
- **WHEN** the events of that workspace are read
- **THEN** there is one `insert` and one `delete` event for that user id, both with actor `system`

#### Scenario: WSP-80 a first sign-in is recorded as system and still succeeds
- **GIVEN** a Google subject never seen before and no actor set (with `app.mode` set to `multi` in the transaction)
- **WHEN** `sign_in_with_identity` runs as `mycrm_app`
- **THEN** it returns the new user and workspace, and the new workspace has an `insert` event for `workspaces` and one for `workspace_members`, both with actor `system`

### Requirement: WSP-81 Audit events cannot be changed or removed
`audit_events` MUST be append-only: `mycrm_app` MUST have no update, delete or truncate privilege, and an update, delete or truncate by any role, including the owner, MUST fail.

#### Scenario: WSP-81 the app role cannot update or delete events
- **GIVEN** an event in workspace A
- **WHEN** `mycrm_app` in workspace A updates it and deletes it
- **THEN** both fail with SQLSTATE 42501 and the event is unchanged

#### Scenario: WSP-81 the owner cannot rewrite history either
- **GIVEN** an event in workspace A
- **WHEN** the owner role runs update, delete and truncate on `audit_events`
- **THEN** each statement fails and the event is unchanged

### Requirement: WSP-82 Every audited write names its actor
The actor kind MUST be `person`, `agent` or `system`; `person` and `agent` MUST have an actor id and `system` MUST NOT. A write by `mycrm_app` without an actor MUST fail and change nothing.

#### Scenario: WSP-82 a missing or invalid actor fails closed
- **GIVEN** `mycrm_app` in workspace A with no `app.actor_kind`, and separately with `app.actor_kind` set to `robot`, or to `person` without `app.actor_id`
- **WHEN** it inserts an invitation in each case
- **THEN** every insert fails (the missing actor with "audit actor not set") and no invitation or event exists

### Requirement: WSP-83 The log records column names, never values
An event MUST NOT contain any value of the changed row other than its row id.

#### Scenario: WSP-83 an invitation insert stores no email or hash
- **GIVEN** an admin creating an invitation for `sam@example.com`
- **WHEN** the resulting event is read as JSON
- **THEN** it contains the column names `email` and `token_hash` but neither `sam@example.com` nor the hash value

### Requirement: WSP-84 Audit events are limited to their workspace
`audit_events` MUST have forced row-level security limited to `app.workspace_id`; with no workspace set nothing is visible.

#### Scenario: WSP-84 another workspace and no workspace see nothing
- **GIVEN** events in workspaces A and B
- **WHEN** `mycrm_app` reads `audit_events` in workspace B, and again with no workspace set
- **THEN** it sees only B's events, then zero rows without an error

### Requirement: WSP-85 Every workspace table carries the audit trigger
Every table with a `workspace_id` column, and `workspaces`, MUST have the `audit_row_change` trigger for insert, update and delete, except tables on a reasoned exception list (`audit_events`, `sessions`).

#### Scenario: WSP-85 a tenant table without the trigger fails the coverage test
- **GIVEN** the coverage check pointed at a scratch schema with a table `widgets (id uuid, workspace_id uuid)` and no trigger
- **WHEN** it runs
- **THEN** it reports "no audit trigger: widgets", and on `public` it reports nothing

### Requirement: WSP-86 Admins read the log newest first with filters
`GET /audit` SHALL return the workspace's events newest first to admins only, filtered by actor kind, actor, table and time range, in keyset pages of at most 100.

#### Scenario: WSP-86 a member cannot read the log
- **GIVEN** a member of workspace A
- **WHEN** they call `GET /audit`
- **THEN** the response is 403

#### Scenario: WSP-86 filters and pages
- **GIVEN** 120 events in workspace A, 30 of them by actor kind `system`
- **WHEN** an admin calls `GET /audit?actorKind=system&limit=20` and then follows `nextCursor`
- **THEN** the first page has 20 `system` events newest first, the second has the other 10, and its `nextCursor` is null

#### Scenario: WSP-86 invalid parameters and store failures fail closed
- **GIVEN** an admin and a store that records its calls
- **WHEN** they call `GET /audit` with `limit=101`, then `actorKind=robot`, then a tampered `before` cursor, and separately with a store that throws
- **THEN** the first three answer 400 without calling the store, and the last answers 503 `{"error":"unavailable"}` with no events

### Requirement: WSP-47 Admins invite and copy the link in the web app
The Members page SHALL let admins invite by email and role, copy the link, see pending invitations and revoke them. It MUST NOT show the form to members or viewers.

#### Scenario: WSP-47 admin invites from the Members page and sees the link
- **GIVEN** an admin on `/members` and an API that returns a link
- **WHEN** they enter an email, pick `viewer` and submit
- **THEN** the page shows the link with a Copy button and the email in the pending list; when the API fails, it shows the error and keeps the inputs

#### Scenario: WSP-47 a member sees no invite form
- **GIVEN** a signed-in member
- **WHEN** they open `/members`
- **THEN** the page shows "Only admins can manage members.", no invite form and no pending list, and the header has no Members link

### Requirement: WSP-48 The accept page starts sign-in with the invitation
The page at `/invite/:workspaceId/:token` SHALL work signed out and link to Google sign-in with the invitation attached. The sign-in page SHALL explain `invite_invalid` and `invite_email_mismatch`. The accept page MUST NOT send its URL as a referrer.

#### Scenario: WSP-48 the accept page links to sign-in with the invitation
- **GIVEN** the path `/invite/<workspace id>/<token>`
- **WHEN** `Root` renders
- **THEN** a link "Sign in with Google to accept" has `href` `/api/auth/google/start?invite=<workspace id>.<token>` and `me()` was not called

#### Scenario: WSP-48 the sign-in page explains invitation errors
- **GIVEN** `/sign-in?error=invite_invalid`, and separately `/sign-in?error=invite_email_mismatch`
- **WHEN** `Root` renders each
- **THEN** the alerts are "This invitation link is no longer valid. Ask your admin for a new one." and "This invitation is for a different email address. Sign in with the invited Google account."

#### Scenario: WSP-48 the accept page sends no referrer
- **GIVEN** the accept page opened at `/invite/<workspaceId>/<token>`
- **WHEN** it renders, and then unmounts
- **THEN** while mounted `document.head` has `<meta name="referrer" content="no-referrer">` and the sign-in link has `rel="noreferrer"`, and after unmount the meta element is gone

### Requirement: WSP-90 Admins see the audit log newest first
The Audit log page at `/audit` SHALL list the workspace's events newest first with time, actor, operation, table, row id and changed columns.

#### Scenario: WSP-90 events are listed with their actor
- **GIVEN** an admin and an API that returns three events: by person "Sam Lee", by an agent and by the system
- **WHEN** the admin opens `/audit`
- **THEN** three rows show in the API's order with actors "Sam Lee", "Agent" and "System" and their changed columns

#### Scenario: WSP-90 a person who left shows as a former member
- **GIVEN** an event with actor kind `person` and `actorName` null
- **WHEN** the page renders it
- **THEN** the actor cell shows "Former member"

### Requirement: WSP-91 Filters narrow the list and stay in the URL
The page SHALL filter by actor kind, table and date range, request only matching events from the API, and keep the filters in the URL query string.

#### Scenario: WSP-91 choosing a filter refetches and updates the URL
- **GIVEN** an admin on `/audit`
- **WHEN** they choose actor kind "System" and table `invitations`
- **THEN** the page calls `/api/audit?actorKind=system&table=invitations`, replaces the list with the result, and the URL query has the same two filters

#### Scenario: WSP-91 opening a filtered URL applies its filters
- **GIVEN** the URL `/audit?actorKind=agent&from=2026-12-01&to=2026-12-09`
- **WHEN** an admin opens it
- **THEN** the filter controls show those values and the first request carries `actorKind=agent` and the start of 1 December and end of 9 December as ISO times

#### Scenario: WSP-91 the audit client call builds the query and never throws
- **GIVEN** a fake fetch answering 200 with events, then 403, then 503, then rejecting
- **WHEN** `auditEvents({ actorKind: "system", table: "invitations", before: "c1" })` is called for each
- **THEN** every call requested `/api/audit?actorKind=system&table=invitations&before=c1&limit=50` with `credentials: "same-origin"`, and the results are ok, forbidden, error and error without throwing

### Requirement: WSP-92 More events load on request
The page SHALL show "Load more" while the API returns a `nextCursor`, and append the next page when it is used.

#### Scenario: WSP-92 load more appends the next page
- **GIVEN** a first page of 50 events with a `nextCursor`
- **WHEN** the admin clicks "Load more" and the API returns 10 events and no cursor
- **THEN** 60 rows show and "Load more" disappears

#### Scenario: WSP-92 a failed load more keeps the rows shown
- **GIVEN** a first page of 50 events with a `nextCursor`
- **WHEN** the admin clicks "Load more" and the API answers 503
- **THEN** the 50 rows stay, an inline alert is shown, and the request carried `before=<nextCursor>`

### Requirement: WSP-93 Only admins see events
Members and viewers MUST NOT see audit events or the header link; opening `/audit` MUST show "Only admins can see the audit log."

#### Scenario: WSP-93 a member gets the admins-only message
- **GIVEN** a signed-in member
- **WHEN** they open `/audit`
- **THEN** the page shows the admins-only message and no event rows, and the header has no "Audit log" link

### Requirement: WSP-94 Errors and empty results are explicit
On an API failure the page MUST show an error with Retry and no event rows; with no matching events it MUST say so.

#### Scenario: WSP-94 an API failure shows an error and no stale rows
- **GIVEN** an admin viewing events who changes a filter
- **WHEN** the API answers 503
- **THEN** the page shows an alert with Retry and no event rows

#### Scenario: WSP-94 no matching events
- **GIVEN** an admin and an API that returns no events
- **WHEN** the page loads
- **THEN** it shows "No events match these filters."
