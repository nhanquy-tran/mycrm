# onboarding Specification

## Purpose
Onboarding gets a new workspace to value fast: connecting the mailbox and calendar the CRM reads from, and showing progress until the first records appear.

## Requirements

### Requirement: ONB-01 Connect starts a Google consent for read-only mail and calendar
A signed-in user SHALL start a Google connection that asks for `gmail.readonly` and `calendar.readonly` with offline access, using PKCE (S256) and a signed, short-lived state cookie bound to the user and workspace. Without a session the start MUST return 401.

#### Scenario: ONB-01 start redirects with scopes, offline access and PKCE
- **GIVEN** a signed-in member of workspace A
- **WHEN** they call `GET /connections/google/start`
- **THEN** the response is 302 to `https://accounts.google.com/o/oauth2/v2/auth` with the two read-only scopes plus `openid email`, `access_type=offline`, `prompt=consent`, `code_challenge_method=S256`, the redirect URI `${PUBLIC_URL}/api/connections/google/callback`, and a signed `mycrm_connect` cookie that expires in 10 minutes; without a session the same call returns 401

### Requirement: ONB-02 A callback without matching state is refused before Google is called
The callback SHALL refuse a missing, expired or tampered state cookie, a state that differs from the query, or a cookie bound to another user or workspace, without calling Google and without storing anything.

#### Scenario: ONB-02 mismatched state stores nothing
- **GIVEN** a valid `mycrm_connect` cookie for user U, and separately a cookie signed for user V
- **WHEN** U calls the callback with a different `state`, and U calls it with V's cookie
- **THEN** both redirect to `/settings/connections?error=invalid_request`, the stub fetch received no request, and `mailbox_connections` has no row

### Requirement: ONB-03 A successful connect stores only the encrypted refresh token
On a valid callback the API SHALL exchange the code, and store the account email, granted scopes and the refresh token as AES-256-GCM ciphertext bound to the workspace and user. The access token MUST NOT be stored.

#### Scenario: ONB-03 the refresh token is stored encrypted
- **GIVEN** a stub token endpoint returning refresh token `1//rt-abc`, access token `ya29.at-xyz`, both scopes and an id token for `Owner@Example.com` with `email_verified` true
- **WHEN** the callback completes for user U in workspace A
- **THEN** it redirects to `/settings/connections?connected=google`, the row has `account_email` `owner@example.com` and both scopes, `refresh_token_ciphertext` starts with `v1.` and contains neither token, and it decrypts to `1//rt-abc` only with U's and A's associated data

### Requirement: ONB-04 Missing scopes or refresh token store nothing
When the granted scopes lack `gmail.readonly` or `calendar.readonly`, or no refresh token is returned, the API SHALL store nothing, revoke the returned token and report the reason.

#### Scenario: ONB-04 calendar not granted
- **GIVEN** a stub token endpoint whose `scope` lacks `calendar.readonly`
- **WHEN** the callback completes
- **THEN** it redirects with `error=missing_scope`, no row exists, and the stub received one revoke request for the returned token

### Requirement: ONB-05 Google failures fail closed
A token endpoint error, a timeout (10 seconds) or a malformed response SHALL end the connect with `provider_error` and nothing stored.

#### Scenario: ONB-05 token endpoint error and timeout
- **GIVEN** a stub token endpoint answering 500, and separately one that never answers
- **WHEN** the callback runs in each case
- **THEN** both redirect with `error=provider_error` and no row exists

### Requirement: ONB-06 Reconnecting replaces and revokes the old token
Connecting again for the same user and workspace SHALL replace the stored token in the same row and revoke the previous refresh token at Google. Two concurrent callbacks MUST end with one row.

#### Scenario: ONB-06 reconnect replaces the token and revokes the superseded one
- **GIVEN** user U connected with refresh token `rt-old`
- **WHEN** U connects again and receives `rt-new`, and two callbacks for U run concurrently
- **THEN** there is one row for U and Google, it decrypts to a token from the latest exchange, and the stub received a revoke request for `rt-old`

### Requirement: ONB-07 Connections are listed without secrets and disconnect deletes the token
`GET /connections` SHALL list only the session user's connections without any token or ciphertext. `DELETE /connections/google` SHALL revoke the token at Google and delete the row, also when the revoke fails. The connection routes SHALL be served by the running API.

#### Scenario: ONB-07 list hides tokens and disconnect deletes even if revoke fails
- **GIVEN** user U connected, and a stub revoke endpoint answering 500
- **WHEN** U lists connections and then disconnects
- **THEN** the list has one item with provider, account email, scopes, status and connected time and no token field, the delete answers `{ revoked: false }`, and no row remains for U

#### Scenario: ONB-07 the connection routes answer through createApp with the connections deps
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `connections` deps that `main.ts` passes, and a signed-in member of workspace A with no connection
- **WHEN** the member sends `GET /connections`
- **THEN** the response is 200 with an empty list, and an app built without the `connections` deps answers 404

### Requirement: ONB-08 Connections are isolated per workspace and per user
Rows in `mailbox_connections` SHALL be visible and writable only for the context workspace and user under row-level security, as the app role `mycrm_app`.

#### Scenario: ONB-08 other users, other workspaces and no context see nothing
- **GIVEN** connections for user U in workspace A, user W in workspace A and user X in workspace B, connected as `mycrm_app`
- **WHEN** acting as U in A it selects all rows, updates W's row and inserts a row for X in B, and then with no workspace or user set it selects all rows
- **THEN** U sees only its own row, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: ONB-09 The encryption key is required
The API SHALL refuse to start when `TOKEN_ENCRYPTION_KEY` is missing or not 32 bytes after base64 decoding. A ciphertext that does not decrypt with the current key MUST NOT yield a token, and the connection SHALL be marked `error`.

#### Scenario: ONB-09 the API refuses to start without a valid TOKEN_ENCRYPTION_KEY
- **GIVEN** `TOKEN_ENCRYPTION_KEY` unset, and separately set to the base64 of 31 bytes
- **WHEN** `loadEncryptionKey(process.env)` runs as `main.ts` runs it before `serve`
- **THEN** both calls throw an error that names `TOKEN_ENCRYPTION_KEY` and does not contain the value

#### Scenario: ONB-09 a wrong key marks the connection
- **GIVEN** a row encrypted with another key
- **WHEN** the refresh token is read for that row
- **THEN** reading throws without returning a token, and the row's status is `error`
