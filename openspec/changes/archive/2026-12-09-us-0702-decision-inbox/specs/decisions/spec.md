## Purpose
The decisions capability holds each workspace's autonomy level per action class and the one admission function that decides whether an action runs, is proposed or is refused (ADR-0005), and the inbox of proposals that people approve or reject.

## ADDED Requirements

### Requirement: DEC-30 Proposals are stored per workspace with evidence, and creation is idempotent
The database SHALL have a `proposals` table with forced RLS, a `workspace_id` tenant column, the audit trigger, and NOT NULL, non-blank `source_type`, `source_id`, `evidence_quote` and `summary`; for `source_type` `instruction` it MUST require a uuid `source_id` and a quote of at most 500 characters. `createProposal` MUST store the trimmed quote with a `pending` row, refuse a blank or over-long quote before inserting, and return the existing row for a repeated `dedupe_key`.

#### Scenario: DEC-30 a proposal needs evidence and a retried create makes one row
- **GIVEN** a workspace A and an input with a `dedupe_key` and the quote `  Please move Acme to won  `
- **WHEN** `createProposal` runs twice with it, then once each with a blank `source_id`, a blank quote, an `instruction` source with a generated uuid and a 500-character sentence, and an `instruction` sentence of 501 characters, and a direct insert adds an `instruction` row whose `source_id` is `abc`
- **THEN** one row for the `dedupe_key` exists, `pending`, with the quote `Please move Acme to won`; the 500-character instruction is stored; the blank inputs and the 501-character sentence are refused and store nothing; the `abc` row fails with a check violation; and each insert is audited (test: `apps/api/src/capabilities/decisions/proposals.db.test.ts`)

### Requirement: DEC-31 The inbox lists proposals by keyset
`GET /proposals` SHALL return the caller's workspace proposals newest first with `ProposalView` fields (the evidence quote and reject reason included) and no payload, filtered by an optional `status`, at most 100 per page (default 50), with a keyset cursor on `(created_at, id)` that survives deletes; a malformed cursor or unknown status MUST answer 400.

#### Scenario: DEC-31 pages follow the cursor and filter by status
- **GIVEN** 5 proposals, 3 `pending` and 2 `rejected`
- **WHEN** a member lists with `limit=2`, follows the cursor to the end, then lists `status=pending`
- **THEN** every row is seen once in newest-first order with its evidence quote, the rejected rows carry their reject reason or null, no `payload` is returned, and the filtered list has 3 rows (test: `apps/api/src/capabilities/decisions/proposals.routes.test.ts`)

#### Scenario: DEC-31 a bad cursor or status is 400
- **GIVEN** a member session
- **WHEN** the member lists with `cursor=abc` and with `status=bogus`
- **THEN** the answers are 400 `invalid_cursor` and 400 `invalid_request` (test: `apps/api/src/capabilities/decisions/proposals.routes.test.ts`)

### Requirement: DEC-32 Approve runs the class handler in the same transaction
`POST /proposals/:id/approve` SHALL, inside the workspace transaction with the session person as actor, on a `pending` proposal, set `approved` with `decided_by` and `decided_at`, call `admit` on the same transaction for the deciding person and the proposal's class, treat both `run` and `propose` as allowed (the person's approval is the decision), run the handler registered for that class on the same transaction, set `done` and answer 200; the status change MUST use `where status = 'pending'`.

#### Scenario: DEC-32 approve runs the handler once and ends done, external send included
- **GIVEN** a `pending` `internal_write` proposal and a `pending` `external_send` proposal, each with a registered handler that writes a marker row
- **WHEN** a member approves both, and two members approve another proposal at the same time
- **THEN** both end `done` with `decided_by` set and their markers written (the `external_send` one although `admit` answered propose); of the two concurrent calls one answers 200 and the other 409 `not_pending`, and the handler ran once (test: `apps/api/src/capabilities/decisions/proposals.db.test.ts`)

### Requirement: DEC-33 A failed approval leaves the proposal pending and a stale one is rejected with its code
If the handler throws `StaleProposalError(code)`, the system MUST undo the handler's writes, set the proposal `rejected` with the approver, `decided_at` and `reject_reason` the code, and answer 409 `stale`. If the handler throws anything else, no handler is registered, or `admit` refuses, the system MUST roll the unit back so the proposal stays `pending`, answering 503 `handler_failed`, 409 `no_handler`, 403 `admission_refused`, or 503 `unavailable` for the refuse reason `unavailable`.

#### Scenario: DEC-33 handler failure, missing handler and refused admission change nothing, a stale proposal is rejected
- **GIVEN** `pending` proposals whose handler throws after writing, with no handler, for `delete` approved by a member, and one whose handler writes a marker then throws `StaleProposalError('stage-changed')`
- **WHEN** each is approved
- **THEN** the first three answer 503, 409 and 403, are still `pending` with no `decided_by`, and have no marker; the stale one answers 409 `stale` with reason `stage-changed`, is `rejected` with `decided_by` the member, `decided_at` set and `reject_reason` `stage-changed`, and its marker does not exist; and `new StaleProposalError('Stage changed')` throws a `TypeError` (test: `apps/api/src/capabilities/decisions/proposals.db.test.ts`)

### Requirement: DEC-34 Reject records the decision without running a handler
`POST /proposals/:id/reject` SHALL set a `pending` proposal to `rejected` with `decided_by` and `decided_at`, leave `reject_reason` null, and MUST NOT run a handler; an id that is not a uuid, is absent or belongs to another workspace MUST answer 404, and a proposal not `pending` MUST answer 409 `not_pending`.

#### Scenario: DEC-34 reject, repeat reject and unknown ids
- **GIVEN** a `pending` proposal, one in workspace B, and a handler that would write a marker
- **WHEN** a member rejects the first twice, then the workspace B id, then `not-a-uuid`
- **THEN** the answers are 200, 409, 404 and 404, the proposal is `rejected` with a null reject reason, and no marker exists (test: `apps/api/src/capabilities/decisions/proposals.routes.test.ts`)

### Requirement: DEC-35 Batch approve and reject take at most 50 ids and answer per id
`POST /proposals/approve` and `POST /proposals/reject` SHALL take `{ ids }` of 1 to 50 distinct uuids (duplicates removed first), decide each id in its own savepoint, and answer 200 with a result per id in request order (a stale proposal's result is `stale` and it is rejected with its code); an empty list, more than 50 ids, a non-array or any non-uuid MUST answer 400 and decide nothing.

#### Scenario: DEC-35 a batch isolates failures
- **GIVEN** four `pending` proposals where the second one's handler throws and the fourth one's throws `StaleProposalError('stage-changed')`, and a duplicate id in the list
- **WHEN** a member batch-approves the ids, then batch-rejects 2 other pending ids
- **THEN** the results are `done`, `failed`, `done`, `stale` and `rejected`, `rejected`, the second stays `pending`, the fourth is `rejected` with reason `stage-changed`, and the duplicate is decided once (test: `apps/api/src/capabilities/decisions/proposals.db.test.ts`)

#### Scenario: DEC-35 over 50, empty or malformed ids is 400
- **GIVEN** a member session and `pending` proposals
- **WHEN** the member posts 51 ids, an empty list, and a list with a non-uuid
- **THEN** each answer is 400 `invalid_request` and no proposal changed (test: `apps/api/src/capabilities/decisions/proposals.routes.test.ts`)

### Requirement: DEC-36 Only members and admins decide
The inbox routes SHALL answer 401 without a session and 403 to a viewer for every route, list included.

#### Scenario: DEC-36 no session and viewer are refused
- **GIVEN** a `pending` proposal
- **WHEN** a request without a session and a viewer each call list, approve, reject and both batch routes
- **THEN** the answers are 401 and 403, and the proposal is unchanged (test: `apps/api/src/capabilities/decisions/proposals.routes.test.ts`)

### Requirement: DEC-37 The decider is set by the server
`decided_by` and `decided_at` MUST come from the session user and the database clock; a request body MUST NOT set them, `workspace_id` or `status`.

#### Scenario: DEC-37 body fields are ignored
- **GIVEN** a `pending` proposal
- **WHEN** a member rejects it with a body naming another user as `decided_by`, a past `decided_at` and another `workspace_id`
- **THEN** `decided_by` is the member, `decided_at` is now and the workspace is unchanged (test: `apps/api/src/capabilities/decisions/proposals.db.test.ts`)

### Requirement: DEC-38 Proposals are isolated per workspace and decided rows stay fixed
Proposals SHALL be visible and changeable only inside their workspace, and with no tenant set the app role MUST see and change no rows. The app role MUST be able to update only `status`, `decided_by`, `decided_at` and `reject_reason`; the database MUST allow only `pending` to `approved` or `rejected` and `approved` to `done`, require the decider when a row leaves `pending`, and accept a kebab-case `reject_reason` only on `pending` to `rejected`.

#### Scenario: DEC-38 another workspace and no tenant see nothing, and a done row cannot be reopened or rewritten
- **GIVEN** proposals in workspaces A and B, and a `done` proposal in A
- **WHEN** the app role reads and updates as workspace A, then with no tenant set, then as A sets the `done` row's status to `pending`, sets its `reject_reason`, changes its `payload` and its `evidence_quote`, and rejects a `pending` row with `reject_reason` `Stage changed!`
- **THEN** A sees only its rows, B's update changes 0 rows, no tenant sees 0 rows, the status and reject reason changes and the bad code fail with a check violation, the `payload` and `evidence_quote` changes fail with permission denied, and both rows are unchanged (test: `apps/api/src/capabilities/decisions/proposals.db.test.ts`)

### Requirement: DEC-39 A database failure answers 503 and decides nothing
If the database fails on any inbox route, the system MUST answer 503 `unavailable` and leave every proposal unchanged.

#### Scenario: DEC-39 a failing database gives 503
- **GIVEN** a pool whose queries fail
- **WHEN** a member lists, approves, rejects and batch-approves
- **THEN** each answer is 503 `unavailable` and no error text contains a payload (test: `apps/api/src/capabilities/decisions/proposals.routes.test.ts`)
