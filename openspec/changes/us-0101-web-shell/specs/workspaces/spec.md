## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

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
For a signed-in person the shell SHALL show a header with the workspace name, their display name (or email when it is null) and their role label.

#### Scenario: WSP-33 a signed-in user sees the workspace name, their name and role in the header
- **GIVEN** `me()` resolves with workspace `Acme`, display name null, email `ana@acme.test` and role `viewer`
- **WHEN** `Root` renders at `/`
- **THEN** the header shows `Acme`, `ana@acme.test` and `Viewer`, and the home section shows "Welcome to Acme"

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
