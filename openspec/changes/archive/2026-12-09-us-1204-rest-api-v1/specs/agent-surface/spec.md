## Purpose
The agent-surface capability lets agents, assistants and integrations act in a workspace; it holds personal agent tokens and the token-authenticated REST API v1.

## ADDED Requirements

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
