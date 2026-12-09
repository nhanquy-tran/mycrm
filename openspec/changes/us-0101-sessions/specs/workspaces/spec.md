## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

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
