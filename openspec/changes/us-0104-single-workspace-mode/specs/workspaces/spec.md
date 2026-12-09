## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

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
