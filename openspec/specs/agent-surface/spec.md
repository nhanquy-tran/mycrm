# agent-surface Specification

## Purpose
The agent-surface capability lets agents and assistants act in a workspace; its first part holds personal agent tokens that carry the owner's rights and chosen scopes.

## Requirements

### Requirement: AGT-01 A member creates a token with chosen scopes, shown once
`POST /settings/agent-tokens` SHALL create a token for the session user from `{ name, scopes, expiresInDays }` and answer 201 with the view and the secret once; the database MUST hold only a keyed HMAC hash and a 12-character prefix.

#### Scenario: AGT-01 a created token is returned once and stored hashed
- **GIVEN** a member
- **WHEN** the member creates a token named "claude" with scopes read and draft, then lists tokens
- **THEN** the create answer has `secret` starting `mcrm_at_`, the stored hash differs from the secret and from its plain sha256, and the list has the token without `secret` or hash (test: `apps/api/src/capabilities/agent-surface/tokens.db.test.ts`)

### Requirement: AGT-02 Invalid token requests are refused
The create route MUST answer 400 `invalid_request` for a malformed body, a name empty or over 80 characters after trimming, empty or unknown scopes, or `expiresInDays` outside 1..365, 401 without a session, 403 for a viewer and 503 on a database failure, writing nothing.

#### Scenario: AGT-02 bad requests write nothing
- **GIVEN** a member, a viewer, a caller with no session and a failing database
- **WHEN** each sends its request: `{}`, scopes `[]`, scopes `["root"]`, `expiresInDays` 0 and a valid body
- **THEN** the member's bad bodies get 400, the viewer 403, no session 401, the failing database 503, and no row exists (test: `apps/api/src/capabilities/agent-surface/tokens.test.ts`)

### Requirement: AGT-03 Listing is paged and own tokens only
`GET /settings/agent-tokens` SHALL return the session user's tokens newest first in pages of at most 50 by keyset on `(created_at, id)`, and MUST answer 400 `invalid_cursor` for a malformed cursor.

#### Scenario: AGT-03 a member sees only their own tokens in pages
- **GIVEN** two members, one with 51 tokens
- **WHEN** the first member lists, follows `next`, and sends cursor `zzz`
- **THEN** the pages hold 50 and 1 tokens without gaps or repeats, the second member sees none of them and the bad cursor gets 400 (test: `apps/api/src/capabilities/agent-surface/tokens.db.test.ts`)

### Requirement: AGT-04 The owner or an admin revokes, repeatably
`DELETE /settings/agent-tokens/:id` SHALL set `revoked_at` once with a `revoked_at is null` guard and answer 204 also on repeat; a non-uuid id MUST answer 404 before any query, and another workspace's token, or another member's token for a non-admin, 404.

#### Scenario: AGT-04 revoke is guarded and scoped
- **GIVEN** a token of member A, member B, an admin and another workspace
- **WHEN** B, the other workspace, then A, A again with the same id, then the admin on a fresh token, and an id `abc` are sent
- **THEN** B and the other workspace get 404 and the token stays valid, A gets 204 and the first `revoked_at` is kept on repeat, the admin gets 204, and `abc` gets 404 with no query run (test: `apps/api/src/capabilities/agent-surface/tokens.db.test.ts`)

### Requirement: AGT-05 A bearer secret resolves to workspace, owner and scopes, or fails closed
`authenticateAgentToken` SHALL return the workspace, user, scopes and the `admit` actor `{ kind: "agent_token", tokenId }` only for a secret whose token is not revoked, not expired and whose owner is still a member with a membership no newer than the token, and MUST return `invalid` for any other secret and `unavailable` on a database failure, never access.

#### Scenario: AGT-05 only a live token authenticates
- **GIVEN** a live token, a revoked one, an expired one, one whose owner left the workspace, one whose owner was removed and added back, and a database that throws
- **WHEN** each secret, and a random string, are authenticated
- **THEN** only the live token returns `ok` with its scopes and an actor of kind `agent_token` with its id, the others and the random string `invalid`, and the failing database `unavailable` (test: `apps/api/src/capabilities/agent-surface/authenticate.db.test.ts`)

### Requirement: AGT-06 Admission checks the token's scope
`admit` for an actor of kind `agent_token`, whose `tokenId` is required, MUST refuse `token_invalid` for a token id that is unknown or not visible to the transaction actor, MUST refuse `scope` when the token lacks the scope of the class (`read` needs read, `internal_write` draft, `record_create`, `merge` and `stage_move` write, `external_send` send) and always for `delete` and `settings`; a token with the scope gets the workspace level of ADR-0005, so `external_send` with send is still propose.

#### Scenario: AGT-06 scopes gate the classes
- **GIVEN** tokens with only read, only draft, only write and only send, owned by an admin, each admitted in a transaction whose actor is kind `agent` with that token's id
- **WHEN** `admit` runs each for `read`, `internal_write`, `merge`, `external_send` and `delete`, then runs an `agent_token` actor with a random uuid, and the read token under a transaction actor with another id
- **THEN** each token gets its level's answer only for its own class, refuse `scope` for the others, `delete` is refused for all, `external_send` with send is propose, and the random id and the mismatched transaction actor get refuse `token_invalid` (test: `apps/api/src/capabilities/decisions/admit-token.db.test.ts`)

### Requirement: AGT-07 A token never exceeds its owner
`admit` SHALL read the owner's role and the token's revocation and expiry in the same statement and tenant as the level, and MUST refuse `token_invalid` for a missing, revoked or expired token, `not_a_member` for an owner no longer in the workspace and `role` where the owner's role would be refused (a viewer's token only for `read`), never running on a stale role.

#### Scenario: AGT-07 owner role and token state apply at once
- **GIVEN** a token with all scopes owned by an admin
- **WHEN** `admit` runs for `merge` before and after the owner is demoted to viewer, after the owner is removed, after revoke, with an expired token, and with an unknown token id
- **THEN** the answers are propose, refuse `role`, refuse `not_a_member`, refuse `token_invalid`, refuse `token_invalid` and refuse `token_invalid` (test: `apps/api/src/capabilities/decisions/admit-token.db.test.ts`)

### Requirement: AGT-08 Tokens are isolated, owner-bound and immutable
Rows of `agent_tokens` SHALL be visible and writable only inside their workspace and only to their owner or a workspace admin; a person MUST be able to insert only a row owned by themselves while an admin or member; with no workspace set a query MUST see nothing, and the app role MUST NOT update any column but `revoked_at`, nor clear or change it once set.

#### Scenario: AGT-08 another workspace sees nothing and scopes cannot be widened
- **GIVEN** workspaces A and B, a token of member M1 in A, a second member M2 and an admin in A
- **WHEN** a query runs as B, with no tenant, as B inserting with A's id, as M2 inserting a row with M1's `user_id`, as M2 selecting and setting `revoked_at` on M1's token, as the admin selecting it, as M1 updating `scopes` and `user_id`, and as M1 setting `revoked_at = null` on a revoked token of theirs
- **THEN** B and the unset query see no rows, both inserts fail with `42501`, M2 sees no row and updates none, the admin sees the row, both column updates fail with a permission error, and the un-revoke matches no row (test: `apps/api/src/capabilities/agent-surface/tokens.db.test.ts`)

### Requirement: AGT-09 The settings page creates and revokes tokens
`AgentTokensPage` SHALL list the person's tokens, create one with chosen scopes showing the secret once, and revoke one, showing an error line when a call fails; the workspace header SHALL link to it for admins and members.

#### Scenario: AGT-09 create shows the secret once and revoke marks the row
- **GIVEN** the page with a working API, then a failing one
- **WHEN** a member ticks read and write, creates a token, reloads the list and clicks revoke, and the API then fails
- **THEN** the secret shows after create and not after reload, the row shows revoked, a failing call shows an error line, and `WorkspaceHeader` shows an "Agent tokens" link to `/settings/agent-tokens` for a member and none for a viewer (test: `apps/web/src/AgentTokensPage.test.tsx`)

### Requirement: AGT-20 The OpenAPI contract is served and true
`GET /api/v1/openapi.json` SHALL return the OpenAPI 3.1 document without credentials, and the document MUST list every `/api/v1` route that is mounted and no route that is not.

#### Scenario: AGT-20 the contract matches the mounted routes
- **GIVEN** the app with the v1 router mounted
- **WHEN** the document is fetched without a token and its paths and methods are compared with the mounted `/api/v1` routes
- **THEN** it answers 200 with `openapi` starting `3.1`, a bearer security scheme, and the two sets are equal (test: `apps/api/src/capabilities/agent-surface/v1-contracts.test.ts`)

### Requirement: AGT-21 Only a live bearer token opens the API
Every `/api/v1` route except the contract SHALL require `Authorization: Bearer <secret>` resolved by `authenticateAgentToken`, MUST answer 401 for a missing, malformed, unknown, revoked or expired secret and for a session cookie alone, including on unknown paths and on paths that only resemble the prefix, and 503 when authentication is `unavailable`, never serving data.

#### Scenario: AGT-21 bad credentials get 401 and a failing lookup 503
- **GIVEN** a live token, a revoked one, an expired one, a signed-in session cookie and an authenticator that can throw
- **WHEN** `GET /api/v1/contacts` is sent with each token, with `Basic abc`, with no header, with only the cookie, `GET /api/v1/nothing`, `GET /api/v1` and `GET //api/v1/contacts` with no header, and once with the failing authenticator
- **THEN** only the live token gets 200, the bad ones and the unknown path get 401 with `WWW-Authenticate: Bearer`, `/api/v1` and `//api/v1/contacts` get 401 with no v1 handler run, and the failing authenticator gets 503 with no contact in the body (test: `apps/api/src/capabilities/agent-surface/v1-auth.test.ts`)

### Requirement: AGT-22 Scope, role and autonomy decide each call
Each route SHALL call `admit` with the token actor before any read or write (`read` for GET, `record_create` for POST) and MUST map the answer: scope missing 403 `insufficient_scope`, owner role or membership refused 403 `forbidden`, level off 403 `action_off`, `propose` 409 `approval_required` with nothing written, `token_invalid` 401, `unavailable` 503.

#### Scenario: AGT-22 admission answers map to statuses
- **GIVEN** tokens with only read, only write and both, a viewer-owned token with both, an autonomy level of suggest for `record_create` in one workspace and off in another
- **WHEN** each sends `GET /api/v1/contacts` and `POST /api/v1/contacts` with a valid body, a token is revoked between two calls, and `admit` is made to fail
- **THEN** the answers are 200 or 403 `insufficient_scope` by scope, 403 `forbidden` for the viewer's POST, 409 `approval_required` for suggest with no contact stored, 403 `action_off` for off, 401 for the revoked token and 503 for the failure (test: `apps/api/src/capabilities/agent-surface/v1-auth.test.ts`)

### Requirement: AGT-23 Contacts list in keyset pages
`GET /api/v1/contacts` SHALL return the token's workspace contacts newest first in pages of `limit` 1..100 (default 50) by keyset on `(created_at, id)` with a `next` cursor, and MUST answer 400 `invalid_request` for a malformed cursor, a `limit` outside 1..100 or a non-uuid `companyId` before any query.

#### Scenario: AGT-23 pages continue and bad input is rejected
- **GIVEN** a read token, 5 contacts in its workspace and 1 in another
- **WHEN** it lists with `limit` 2 and follows `next` twice, then sends cursor `zzz`, `limit` 0 and `companyId` `abc`
- **THEN** the pages hold 2, 2 and 1 contacts without gaps, repeats or the other workspace's contact, the last `next` is null, and the three bad requests get 400 with no query run (test: `apps/api/src/capabilities/agent-surface/v1-records.db.test.ts`)

### Requirement: AGT-24 One contact by id, only in the token's workspace
`GET /api/v1/contacts/:id` SHALL return the contact, and MUST answer 404 for a non-uuid id before any query, an absent id or an id in another workspace.

#### Scenario: AGT-24 foreign and malformed ids are 404
- **GIVEN** a read token in workspace A, a contact in A and one in B
- **WHEN** it gets A's contact, B's contact, a random uuid and `abc`
- **THEN** the answers are 200, 404, 404 and 404, the last without a query (test: `apps/api/src/capabilities/agent-surface/v1-records.db.test.ts`)

### Requirement: AGT-25 A write token creates a contact the way the form does
`POST /api/v1/contacts` SHALL create a contact from the same fields and rules as the records POST, answer 201 with the view, record no person edit (a token write never outranks evidence-backed AI values) and audit the insert with actor kind `agent` and the token id; it MUST answer 400 `invalid_request` for a non-JSON body or a missing `firstName`, 400 `company_not_found` for an unknown `companyId` and 503 on a store failure, writing nothing.

#### Scenario: AGT-25 create records edits and the token in the audit
- **GIVEN** a write token owned by member M, and a store that can fail
- **WHEN** it posts `{ firstName: "Ada", email: "ada@example.com" }`, then `{}`, text that is not JSON, an unknown `companyId`, and once more with a failing store
- **THEN** the first answers 201 with no `person_edits` row for the contact and an audit row with actor kind `agent` and the token id, the next three get 400, the failing store 503, and only one contact exists (test: `apps/api/src/capabilities/agent-surface/v1-records.db.test.ts`)

### Requirement: AGT-26 Proposals can be read, never changed, without payload
`GET /api/v1/proposals` SHALL list the workspace's proposals newest first with the status filter and keyset paging of the decision inbox, return `ProposalView` without `payload`, and MUST require scope `read` and an owner who is admin or member (403 `forbidden` for a viewer-owned token); no `/api/v1` route SHALL approve or reject.

#### Scenario: AGT-26 the list hides the payload and has no decide route
- **GIVEN** a read token, a pending proposal whose payload holds a secret marker, a token with only write, and a read token owned by a viewer
- **WHEN** the read token lists with `status=pending` and with `status=bogus`, sends `POST /api/v1/proposals/<id>/approve`, the write-only token lists, and the viewer-owned token lists proposals and contacts
- **THEN** the list holds the proposal without `payload` or the marker, `bogus` gets 400, the approve call gets 404 and the proposal stays pending, the write-only token gets 403 `insufficient_scope`, and the viewer-owned token gets 403 `forbidden` on proposals and 200 on contacts (test: `apps/api/src/capabilities/agent-surface/v1-records.db.test.ts`)

### Requirement: AGT-27 Each token has its own request budget
The API SHALL allow at most the configured number of authenticated requests per token per 60-second window and MUST answer further ones 429 `rate_limited` with a `Retry-After` header and no database call, without affecting other tokens; the window MUST reset after it ends.

#### Scenario: AGT-27 a token over its budget gets 429 and others do not
- **GIVEN** a limit of 3 per window, two live tokens and a controllable clock
- **WHEN** token one sends 4 requests, token two sends 1, the clock moves 61 seconds and token one sends 1
- **THEN** token one's fourth gets 429 with `Retry-After` and no query, while token two and token one after the window get 200 (test: `apps/api/src/capabilities/agent-surface/v1-ratelimit.test.ts`)

### Requirement: AGT-28 A request never leaves its token's workspace
The workspace of every `/api/v1` query SHALL come from the token row, never from the request, and a query made with a token MUST NOT see or change another workspace's rows.

#### Scenario: AGT-28 a header or body naming another workspace is ignored
- **GIVEN** tokens in workspaces A and B, each with contacts
- **WHEN** A's token lists and creates with an `X-Workspace-Id` header and a `workspaceId` body field naming B
- **THEN** only A's contacts are listed, the new contact belongs to A, and B's contacts are unchanged (test: `apps/api/src/capabilities/agent-surface/v1-records.db.test.ts`)
