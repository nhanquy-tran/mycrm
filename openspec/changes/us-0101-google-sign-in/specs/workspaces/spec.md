## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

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
