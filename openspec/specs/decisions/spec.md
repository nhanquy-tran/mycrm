# decisions Specification

## Purpose
The decisions capability holds each workspace's autonomy level per action class and the one admission function that decides whether an action runs, is proposed or is refused (ADR-0005).

## Requirements

### Requirement: DEC-01 A class without a stored level uses the ADR-0005 default
`admit` and `GET /settings/autonomy` SHALL use these defaults for an agent when a workspace has no row for the class: `read` do_silently; `internal_write` and `record_create` do_and_tell; `merge`, `stage_move` and `external_send` suggest; `delete` and `settings` off.

#### Scenario: DEC-01 a new workspace gets the default levels
- **GIVEN** a workspace with no `autonomy_settings` rows
- **WHEN** `admit` runs for an agent once per action class
- **THEN** the levels are the defaults above and each answer carries that level (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

### Requirement: DEC-02 Admission maps the level to run, propose or refuse
`admit(client, { workspaceId, actor, actionClass })` SHALL return `propose` for `suggest`, `run` with `notify: true` for `do_and_tell`, `run` with `notify: false` for `do_silently`, and `refuse` for `off`, reading the stored level on every call.

#### Scenario: DEC-02 each level gives its decision and a change applies at once
- **GIVEN** an agent and class `merge` set to each of the four levels in turn
- **WHEN** `admit` runs after each change
- **THEN** the answers are propose, run with notify, run without notify and refuse (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

### Requirement: DEC-03 External sends never exceed suggest on the free plan
`external_send` SHALL never be admitted above `suggest`: the database MUST reject a stored `do_and_tell` or `do_silently` for it, and `admit` MUST answer propose for any actor, person included, when it reads a higher level.

#### Scenario: DEC-03 the database rejects a higher external send level
- **GIVEN** a workspace
- **WHEN** a row for `external_send` with level `do_silently` is inserted as the app role
- **THEN** the insert fails with a check violation and no row exists (test: `apps/api/src/capabilities/decisions/decisions.db.test.ts`)

#### Scenario: DEC-03 admit lowers a higher level and treats a person the same
- **GIVEN** a stub store that returns `do_silently` for `external_send`, and an admin person
- **WHEN** `admit` runs for the agent and for the admin
- **THEN** both answers are propose (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

### Requirement: DEC-04 Admission checks the role of a person
For a person actor `admit` SHALL read the role from `workspace_members` in the same statement and under the same tenant setting as the stored level, never from a passed or cached role, and refuse a non-member with `not_a_member`, a viewer for every class but `read` with `role`, and a member for `delete` and `settings` with `role`; an allowed person gets `run`.

#### Scenario: DEC-04 roles limit what a person may do
- **GIVEN** an admin, a member, a viewer and a user outside the workspace
- **WHEN** `admit` runs for `read`, `merge` and `delete`
- **THEN** the viewer is refused `merge` and `delete`, the member is refused `delete`, the admin runs all three and the outsider is refused all (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

### Requirement: DEC-05 Admission fails closed
`admit` SHALL return `refuse` with reason `unknown_class` for an unknown class, `unavailable` when a database read fails, and `workspace_mismatch` when the transaction's `app.workspace_id` is unset or differs from `workspaceId`; it MUST read that setting in the same statement as the role and level, MUST NOT fall back to the defaults for a missing tenant, and MUST NOT throw or return `run` in any of these cases.

#### Scenario: DEC-05 a failing read or an unknown class refuses
- **GIVEN** a client whose query throws, and a class name `shred`
- **WHEN** `admit` runs for an agent with each
- **THEN** both answers are refuse with `unavailable` and `unknown_class`, with no exception (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

#### Scenario: DEC-05 a missing or different tenant refuses instead of using defaults
- **GIVEN** workspaces A and B, with `internal_write` set to `off` in A
- **WHEN** `admit` runs for an agent, `workspaceId` A and `internal_write` on a real app-role transaction with no tenant set, then with tenant B, then with tenant A
- **THEN** the first two answers are refuse `workspace_mismatch` (not the `do_and_tell` default) and the third is refuse with level `off` (test: `apps/api/src/capabilities/decisions/decisions.db.test.ts`)

### Requirement: DEC-06 Admins read all settings
`GET /settings/autonomy` SHALL return all eight classes with level and `source` (`default` or `set`) to every member of the workspace (admin, member and viewer); no session MUST answer 401 and a database failure 503. `PUT` stays admin-only (DEC-07).

#### Scenario: DEC-06 an admin reads defaults and changed levels
- **GIVEN** a workspace where `merge` was set to `off`
- **WHEN** an admin, a member and a viewer call GET, then a caller with no session
- **THEN** each of the three gets eight entries with `merge` off and `source: set` and the others `default`, and the caller with no session gets 401 (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

### Requirement: DEC-07 Admins change a level, audited and idempotent
`PUT /settings/autonomy` SHALL upsert one level for `{ actionClass, level }` by `(workspace_id, action_class)` for admins only, record `updated_by` and an audit event with the person as actor, and leave one row after repeated or concurrent calls; a member MUST get 403 with the row unchanged and a database failure 503.

#### Scenario: DEC-07 a PUT is stored, audited and repeatable
- **GIVEN** an admin
- **WHEN** the admin sends the same PUT for `merge` twice and two concurrent PUTs for `merge` with different levels
- **THEN** one row exists with the last level, `updated_by` is the admin and the audit log holds events for table `autonomy_settings` with `row_id` `merge`, the workspace's id and actor kind `person` with the admin's id (test: `apps/api/src/capabilities/decisions/decisions.db.test.ts`)

#### Scenario: DEC-07 a member cannot change a level
- **GIVEN** a member session
- **WHEN** the member sends PUT for `merge` `off`
- **THEN** the answer is 403 and no row exists (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

### Requirement: DEC-08 Invalid changes are refused with 400
`PUT /settings/autonomy` MUST answer 400 `invalid_request` for a malformed body, a missing or non-string field, an unknown class or an unknown level, and 400 `exceeds_plan` for `external_send` above `suggest`, without writing a row.

#### Scenario: DEC-08 bad bodies and a higher external send level write nothing
- **GIVEN** an admin
- **WHEN** the admin sends `{}`, `{ "actionClass": "merge", "level": 3 }`, `{ "actionClass": "shred", "level": "off" }` and `{ "actionClass": "external_send", "level": "do_and_tell" }`
- **THEN** the first three answer 400 `invalid_request`, the last 400 `exceeds_plan`, and no row exists (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

### Requirement: DEC-09 Settings are isolated per workspace
Rows of `autonomy_settings` SHALL be visible and writable only inside their own workspace; with no workspace set a query MUST see nothing.

#### Scenario: DEC-09 another workspace and no tenant see nothing
- **GIVEN** workspaces A and B, with a row in A
- **WHEN** a query runs as B, with no workspace set, and as B inserting a row with A's id
- **THEN** B sees no rows, the unset query sees none and the insert fails with `42501` (test: `apps/api/src/capabilities/decisions/decisions.db.test.ts`)

### Requirement: DEC-10 The web client reads and changes autonomy settings
The web autonomy client SHALL call `GET /api/settings/autonomy` and `PUT /api/settings/autonomy` with `{ actionClass, level }`, answer ok only for a 200 with a well-formed body, and MUST map 400 `exceeds_plan` to `exceeds_plan`, 403 to `forbidden` and every other status, bad body or network error to a failure, never throwing.

#### Scenario: DEC-10 the client maps answers and fails safe
- **GIVEN** a stub fetch answering in turn 200 with eight settings, 503, a 200 without `settings`, a network error, then for PUT 200, 400 `exceeds_plan`, 403 and 503
- **WHEN** the client lists the settings four times and sends four updates for `merge`
- **THEN** the lists answer ok then three failures, the PUT body is `{ "actionClass": "merge", "level": ... }`, and the updates answer ok, `exceeds_plan`, `forbidden` and failure without an exception (test: `apps/web/src/api.test.ts`)

### Requirement: DEC-11 The page shows every action class with its four levels
`/settings/autonomy` SHALL show one row per class returned by the API, in that order, each with the levels Suggest, Do and tell me, Do silently and Off, the current level selected and "Default" on a row whose `source` is `default`.

#### Scenario: DEC-11 an admin sees eight rows with the current levels
- **GIVEN** an admin and an API answering the eight classes with `merge` set to `off` and the rest on their defaults
- **WHEN** the page loads
- **THEN** it shows eight radio groups in API order, Merge has Off selected without "Default", Read has Do silently selected with "Default", and each group has the four levels (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-12 An admin changes a level with one PUT
When an admin selects a level the page SHALL send one PUT for that class, disable that row's controls until it answers, and on success show the returned level and "Saved" in that row.

#### Scenario: DEC-12 a change is sent once and shown as saved
- **GIVEN** an admin on the page and a PUT that resolves only when the test releases it
- **WHEN** the admin selects Off for Merge and clicks Suggest on the same row before the answer
- **THEN** exactly one PUT is sent with `merge` and `off`, the Merge radios are disabled while it is in flight, and after a 200 the row shows Off selected and "Saved" (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-13 A failed change reverts and explains
When a PUT fails the page MUST put the row back to its last saved level and show in that row "External sends need approval on the free plan." for `exceeds_plan`, "Only admins can change autonomy levels." for 403 and "Couldn't save. Please try again." for any other failure.

#### Scenario: DEC-13 server, plan and role failures revert the row
- **GIVEN** an admin on the page with Merge at Suggest and an update that answers failure, then `forbidden`
- **WHEN** the admin selects Off for Merge twice
- **THEN** after each answer Merge shows Suggest selected, no "Saved", and the matching message in an alert in the Merge row (test: `apps/web/src/AutonomyPage.test.tsx`)

#### Scenario: DEC-13 an exceeds-plan answer explains the free-plan cap
- **GIVEN** an admin on the page with External send at Suggest and an update that answers `exceeds_plan`
- **WHEN** the admin selects Off for External send
- **THEN** External send shows Suggest selected and the alert says "External sends need approval on the free plan." (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-14 External send above suggest is locked
For `external_send` the page MUST show Do and tell me and Do silently disabled and labelled "Locked on the free plan" for every role, and MUST NOT send a PUT with those levels.

#### Scenario: DEC-14 the higher external send levels are locked for an admin
- **GIVEN** an admin on the page
- **WHEN** the admin clicks Do silently and Do and tell me in the External send row
- **THEN** both radios are disabled, "Locked on the free plan" is shown in that row, Suggest stays selected and no PUT is sent (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-15 Members and viewers see the settings read-only
For a member or viewer the page SHALL show every row and its current level with all radios disabled and the note "Only admins can change autonomy levels.", and MUST NOT send a PUT.

#### Scenario: DEC-15 a member and a viewer cannot change a level
- **GIVEN** a member, then a viewer, and an API answering the eight classes
- **WHEN** each opens the page and clicks Off for Merge
- **THEN** each sees eight rows with the current levels, every radio disabled, the note, and no PUT is sent (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-16 A failed load shows no controls
When the settings cannot be loaded the page MUST show "We can't load autonomy settings right now." with a Retry button and no radios, never default levels, and Retry SHALL load again.

#### Scenario: DEC-16 a failed load offers retry and then shows the rows
- **GIVEN** an admin and a list that fails once and then answers the eight classes
- **WHEN** the page loads and the admin clicks Retry
- **THEN** first the message and Retry show with no radios, then the eight rows show (test: `apps/web/src/AutonomyPage.test.tsx`)

### Requirement: DEC-17 The page is reachable from the header
The app SHALL render the autonomy page at `/settings/autonomy` inside the signed-in shell, and the workspace header SHALL show an "Autonomy" link to it for admins, members and viewers.

#### Scenario: DEC-17 the route renders the autonomy page
- **GIVEN** a signed-in member at `/settings/autonomy`
- **WHEN** the app renders
- **THEN** the header and the autonomy page heading show, and the page is read-only (test: `apps/web/src/Root.test.tsx`)

#### Scenario: DEC-17 every role sees the Autonomy link
- **GIVEN** the header for an admin, a member and a viewer
- **WHEN** each renders
- **THEN** each shows a link "Autonomy" to `/settings/autonomy` (test: `apps/web/src/WorkspaceHeader.test.tsx`)

### Requirement: DEC-30 Proposals are stored per workspace with evidence, and creation is idempotent
`proposals` SHALL have forced RLS, `workspace_id`, the audit trigger, and NOT NULL non-blank `source_type`, `source_id`, `summary`; `evidence_quote` MUST be non-blank unless null with `quote_removed_at` set (source mail removed). An `instruction` source MUST have a uuid `source_id` and a quote of at most 500 characters. `createProposal` MUST store the trimmed quote with a `pending` row, refuse a blank or over-long quote, and return the existing row for a repeated `dedupe_key`.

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

### Requirement: DEC-40 The web client lists and decides proposals
The web proposals client SHALL call `GET /api/proposals?status=pending` with an optional `limit` and `cursor`, and `POST /api/proposals/approve` or `POST /api/proposals/reject` with `{ ids }`; it MUST answer ok only for a 200 whose rows each have `evidenceQuote` as a non-blank string or null (removed), and MUST map every other status, a malformed body (blank, numeric or missing `evidenceQuote`) and a network error to an error result without throwing.

#### Scenario: DEC-40 the client maps answers and fails safe
- **GIVEN** a stub fetch answering in turn 200 with two rows and a next cursor, 503, a 200 with a row whose `evidenceQuote` is null, a 200 with a row whose `evidenceQuote` is blank, a 200 with a row whose `evidenceQuote` is a number, a 200 with a row missing it, a network error, then for a batch 200 with results including a `stale` outcome, 400, 403 and a network error
- **WHEN** the client lists seven times (the first with a cursor and limit 50) and approves `[a, b]` once and rejects `[a]` three times
- **THEN** the list URL carries `status=pending`, the limit and the cursor, the lists answer ok with the rows and cursor, an error for the 503, ok with the null-quote row and `evidenceQuote` null, then four errors (blank, number, missing, network; CAP-93 accepts only a non-blank string or null), the batch bodies are `{ "ids": [...] }` to the approve and reject paths, and the batches answer ok with the results (the `stale` one intact) then three errors, with no exception (test: `apps/web/src/api.test.ts`)

### Requirement: DEC-41 The inbox shows pending proposals with their evidence quote
`/inbox` SHALL show, for a member or admin, the pending proposals newest first, each with its action class label, summary, evidence quote and source type, and a Load more control while the API returns a next cursor; summary and quote MUST be rendered as plain text, never as HTML or links. A row whose `evidenceQuote` is null SHALL show "Source removed" in place of the quote, with no quote element, and keep its summary, class label, source type and select checkbox.

#### Scenario: DEC-41 rows show class, summary, quote and source, and Load more appends
- **GIVEN** a member and a client answering a first page of two proposals (one whose quote is `<b>Call me</b> https://x.test`) with a cursor, then a second page of one
- **WHEN** the page loads and the member clicks Load more
- **THEN** three rows show in API order with their class labels, summaries, quotes and source types, the quote shows the literal text with no `b` element and no link, the second list call carries the cursor, and Load more is gone (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-41 an empty inbox says so
- **GIVEN** a member and a client answering no rows
- **WHEN** the page loads
- **THEN** it shows "Nothing waiting for you." and no approve or reject button (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-41 the empty state waits for the last page
- **GIVEN** a member and a client answering an empty first page with a cursor, then a page of one proposal with a cursor, then a page of one proposal with no cursor
- **WHEN** the page loads, and the member approves the only loaded row
- **THEN** the next page loads by itself without "Nothing waiting for you.", and after the approval empties the list the following page loads by itself with the cursor; "Nothing waiting for you." shows only when no cursor is left (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-41 a page loaded during a batch does not bring back decided rows
- **GIVEN** a member, a first page of two proposals with a cursor, and a second page that answers late with one of them and a new one
- **WHEN** the member clicks Load more, approves the first row before the second page answers, and then it answers
- **THEN** the approved row stays gone and the new row shows (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: CAP-94 a proposal with a removed quote shows Source removed and can be decided
- **GIVEN** a member and a client answering two rows, one with `evidenceQuote` null and one with a quote
- **WHEN** the page loads, and the member selects the null-quote row and approves it
- **THEN** that row shows its summary, class label, source type and "Source removed" with no `blockquote`, the other row shows its quote, and the approve call carries the null-quote row's id (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-42 The class filter narrows the loaded rows and their selection
The page SHALL filter the loaded rows by action class in the browser, and changing the filter MUST clear the selection of every row it hides.

#### Scenario: DEC-42 filtering hides rows and drops their selection
- **GIVEN** a member with loaded `merge` and `move_stage` proposals, both selected
- **WHEN** the member picks the class Merge and clicks Approve selected
- **THEN** only the `merge` row shows, no new list call was made, and the batch sends only the `merge` id (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-43 Batch approve and reject send the selected ids once and apply results per row
Approve selected and Reject selected SHALL send one batch request with the selected ids and stay disabled while it is in flight; rows answered `done`, `rejected`, `stale`, `not_pending` or `not_found` MUST be removed, and rows answered `refused`, `no_handler`, `failed` or an outcome the page does not know MUST stay listed and selected with their message.

#### Scenario: DEC-43 approve applies each outcome
- **GIVEN** a member with six selected rows and a batch that resolves only when the test releases it with `done`, `not_pending`, `stale`, `refused`, `failed` and `later_outcome`
- **WHEN** the member clicks Approve selected twice before the answer
- **THEN** one request was sent, the buttons were disabled while it was in flight, the first three rows are gone with "Some items were already decided." and "Some items were out of date and were rejected.", and the last three stay selected with "You can't approve this action.", "Couldn't complete. Try again." and "Couldn't complete. Try again." (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-43 reject removes the rejected rows
- **GIVEN** a member with two selected rows
- **WHEN** the member clicks Reject selected and the batch answers `rejected` for both
- **THEN** the request went to the reject call with both ids and both rows are gone (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-44 At most 50 rows are decided at once
The page MUST disable Approve selected and Reject selected when no row or more than 50 rows are selected, and show "Select at most 50 at a time." when more than 50 are selected.

#### Scenario: DEC-44 51 selected rows cannot be sent
- **GIVEN** a member with 51 loaded rows
- **WHEN** the member clicks "Select all shown", then clears one row
- **THEN** with 51 selected both buttons are disabled with the message and no request is sent; with 50 they are enabled (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-45 Failures keep the inbox safe
If the list fails the page MUST show "We can't load the inbox right now." with Retry and no rows; if a batch fails the page MUST keep every row and the selection and show "Couldn't save your decisions. Please try again."

#### Scenario: DEC-45 a failed load and a failed batch change nothing on screen
- **GIVEN** a member and a client whose first list fails, second list answers two rows, and batch answers error
- **WHEN** the page loads, the member clicks Retry, selects both rows and clicks Approve selected
- **THEN** first the load message and Retry show with no rows or buttons, then two rows show, and after the failed batch both rows are still listed and selected with the alert (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-46 Viewers cannot review proposals
For a viewer the page SHALL show "Only members and admins can review proposals." and MUST NOT call the proposals client.

#### Scenario: DEC-46 a viewer sees the message and no call is made
- **GIVEN** a viewer and a client that records calls
- **WHEN** the page loads
- **THEN** the message shows, no row or button shows, and the client was not called (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-47 The header links to the inbox with the pending count
The header SHALL show an "Inbox" link to `/inbox` for members and admins with the number of pending proposals from one list call of limit 100, read when the shell loads and again after each batch on `/inbox` that answered 200, "99+" when 100 rows come back, and no number for 0 rows or a failed call; a viewer MUST get no link and no call.

#### Scenario: DEC-47 count, 99+, failure and viewer
- **GIVEN** a header rendered for a member with a client answering 3 rows, then 100 rows, then an error, then for a viewer
- **WHEN** each header renders
- **THEN** the link reads "Inbox (3)", "Inbox (99+)" and "Inbox", each list call asked for `status=pending` and limit 100, and the viewer sees no Inbox link and made no call (test: `apps/web/src/WorkspaceHeader.test.tsx`)

#### Scenario: DEC-47 the count refreshes after a batch
- **GIVEN** a signed-in member at `/inbox` whose header reads "Inbox (2)" and a client whose next list answers 0 rows
- **WHEN** the member selects both rows and Approve selected answers `done` for both
- **THEN** the header makes one more list call and reads "Inbox" with no number (test: `apps/web/src/Root.test.tsx`)

### Requirement: DEC-48 The inbox route is in the signed-in shell
`/inbox` SHALL render the inbox page inside the signed-in shell with the session role.

#### Scenario: DEC-48 the route renders the inbox
- **GIVEN** a signed-in member and a proposals client answering one row
- **WHEN** Root renders at `/inbox`
- **THEN** the header and the inbox row show (test: `apps/web/src/Root.test.tsx`)

### Requirement: DEC-50 A handler's inverse is stored with the proposal
When a handler returns an inverse payload, the decide step SHALL store it on the proposal in the same transaction before status `done`; the inverse MUST NOT be returned by the API or logged.

#### Scenario: DEC-50 approve stores the inverse and the view hides it
- **GIVEN** a `pending` proposal whose handler returns an inverse
- **WHEN** a member approves it and lists proposals
- **THEN** the row is `done` with the inverse stored, the listed view has `undoable: true` and no inverse (test: `apps/api/src/capabilities/decisions/undo.db.test.ts`)

### Requirement: DEC-51 do_and_tell actions are recorded as done with undo
`recordDone` SHALL insert a `done` proposal with evidence, summary and inverse and no human decider, on the caller's transaction, once per `dedupe_key`; a blank evidence reference MUST fail.

#### Scenario: DEC-51 a do_and_tell action appears as done and a retry makes one row
- **GIVEN** a workspace and an action input with a `dedupe_key`
- **WHEN** `recordDone` runs twice, and once with a blank `source_id`
- **THEN** one `done` row exists with `decided_by` null and `undoable: true`, and the blank one fails (test: `apps/api/src/capabilities/decisions/undo.db.test.ts`)

### Requirement: DEC-52 Undo runs once and records who decided
`POST /proposals/:id/undo` SHALL, inside the workspace transaction with the session person as actor, set a `done` proposal with an inverse to `undone` with `undone_by` and `undone_at` using `where status = 'done'`, run the undo function registered for its class on the same transaction and answer 200; the audit log MUST hold the change with actor kind `person` and the undoer's id.

#### Scenario: DEC-52 undo runs once even when called twice at the same time
- **GIVEN** a `done` proposal with an inverse and a registered undo function that writes a marker
- **WHEN** two members undo it at the same time
- **THEN** one answers 200 and the other 409 `not_undoable`, the proposal is `undone` with `undone_by` the winner, the marker exists once and the audit event names the person (test: `apps/api/src/capabilities/decisions/undo.db.test.ts`)

### Requirement: DEC-53 Undo after a later change to the same field is refused
If the undo function finds that the field no longer holds the value the action wrote, it SHALL throw a conflict and the route MUST answer 409 `changed_since`, leave the proposal `done` and change nothing.

#### Scenario: DEC-53 a later edit blocks the undo
- **GIVEN** a `done` proposal that set a field, and a person's later edit of that field
- **WHEN** a member undoes the proposal
- **THEN** the answer is 409 `changed_since`, the field keeps the person's value and the proposal is still `done` (test: `apps/api/src/capabilities/decisions/undo.db.test.ts`)

### Requirement: DEC-54 Only done proposals with an inverse and an undo function can be undone
Undo MUST answer 409 `not_undoable` for a proposal that is not `done` or has no inverse, 409 `no_undo` when no undo function is registered for its class, and 404 for an id that is not a uuid, absent or in another workspace; each leaves the row unchanged.

#### Scenario: DEC-54 pending, rejected, undone, no inverse, no undo and unknown ids
- **GIVEN** proposals that are `pending`, `rejected`, already `undone`, `done` without inverse, `done` with a class that has no undo function, and one in workspace B
- **WHEN** a member undoes each, then `not-a-uuid`
- **THEN** the answers are 409 `not_undoable` (four times), 409 `no_undo`, 404 and 404, and every row is unchanged (test: `apps/api/src/capabilities/decisions/undo.routes.test.ts`)

### Requirement: DEC-55 A failing undo leaves the proposal done
If the undo function throws or `admit` refuses the person, the system MUST roll the unit back and answer 503 `undo_failed` or 403 `admission_refused`, with the proposal still `done` and nothing the undo wrote persisted.

#### Scenario: DEC-55 a throwing undo and a refused person change nothing
- **GIVEN** a `done` proposal whose undo function throws after writing, and a `done` `delete` proposal undone by a member
- **WHEN** each is undone
- **THEN** the answers are 503 `undo_failed` and 403 `admission_refused`, both rows are `done` with no `undone_by` and the marker row does not exist (test: `apps/api/src/capabilities/decisions/undo.db.test.ts`)

### Requirement: DEC-56 The database fixes the undo transition
The database SHALL allow `done` to `undone` only with `undone_by` and `undone_at` set, MUST keep an `undone` row fixed, MUST reject any other status change from `done`, and MUST let the app role update only `status`, `decided_by`, `decided_at`, `inverse`, `undone_by` and `undone_at`.

#### Scenario: DEC-56 reopening, rewriting and undoing without an undoer fail
- **GIVEN** a `done` and an `undone` proposal
- **WHEN** the app role sets the `undone` row to `done`, sets the `done` row to `undone` without `undone_by`, to `pending`, and changes a `done` row's `payload`
- **THEN** the first three fail with a check violation, the payload change fails with permission denied and the rows are unchanged (test: `apps/api/src/capabilities/decisions/undo.db.test.ts`)

### Requirement: DEC-57 Only members and admins undo, and the undoer is set by the server
Undo SHALL answer 401 without a session and 403 to a viewer; `undone_by` and `undone_at` MUST come from the session and the database clock, never from the body.

#### Scenario: DEC-57 no session, viewer and body fields
- **GIVEN** a `done` proposal with an inverse
- **WHEN** a request without a session, a viewer, and then a member with a body naming another `undone_by` call undo
- **THEN** the answers are 401, 403 and 200, and `undone_by` is the member (test: `apps/api/src/capabilities/decisions/undo.routes.test.ts`)

### Requirement: DEC-58 Undo data is isolated per workspace
A proposal's inverse and undo fields SHALL be visible and changeable only inside its workspace, and with no tenant set the app role MUST see and change no rows.

#### Scenario: DEC-58 another workspace and no tenant cannot undo
- **GIVEN** a `done` proposal with an inverse in workspace A
- **WHEN** the app role updates it as workspace B and with no tenant set
- **THEN** 0 rows change and the proposal is still `done` (test: `apps/api/src/capabilities/decisions/undo.db.test.ts`)

### Requirement: DEC-59 A database failure on undo answers 503
If the database fails on the undo route, the system MUST answer 503 `unavailable` with no inverse or payload text in the error.

#### Scenario: DEC-59 a failing database gives 503
- **GIVEN** a pool whose queries fail
- **WHEN** a member undoes a proposal
- **THEN** the answer is 503 `unavailable` and the body has no payload text (test: `apps/api/src/capabilities/decisions/undo.routes.test.ts`)

### Requirement: DEC-60 A send-mail proposal is stored with evidence and no mail is sent
`proposeSendMail` SHALL call `admit` for class `external_send` and, when it answers `propose`, store one `pending` proposal whose payload holds only kind `send-mail` and the outbox id, whose summary shows the recipients, the subject and the body's first 500 characters (with `…` when longer), and the caller's evidence, plus one `awaiting` `outbound_mail` row holding the mail; it MUST NOT send anything. When `admit` refuses it MUST store nothing and return `refused`.

#### Scenario: DEC-60 a proposal is stored and nothing is sent
- **GIVEN** a connection with the send scope, a contact `ann@x.com` and the default `external_send` level
- **WHEN** `proposeSendMail` runs for `ann@x.com` with evidence and a 600-character body
- **THEN** one pending proposal exists with the evidence quote, a payload without subject or body, and a summary holding the address, the subject and the body's first 500 characters followed by `…`; one `awaiting` row holds the mail; with the level `off` it returns `refused` and nothing is stored (test: `apps/api/src/capabilities/decisions/send-mail.test.ts`)

### Requirement: DEC-61 Recipients must be existing contacts
`proposeSendMail` MUST return `recipient_not_contact` and store nothing when any recipient address is not the email of a contact in the workspace, compared trimmed and case-insensitively. It SHALL return `invalid_request` for zero or more than 5 recipients, a subject or address with a line break, a blank subject or body, or a person caller whose `fromUserId` is not their own user id.

#### Scenario: DEC-61 a non-contact or malformed request is refused
- **GIVEN** a contact `ann@x.com` and a contact with a null email
- **WHEN** `proposeSendMail` runs for `[ANN@x.com]`, for `[ann@x.com, bob@x.com]`, for a subject containing a line break, and as person P with another member's `fromUserId`
- **THEN** the first stores a proposal, the second returns `recipient_not_contact`, the third and fourth `invalid_request`, and the last three store nothing (test: `apps/api/src/capabilities/decisions/send-mail.test.ts`)

### Requirement: DEC-62 Without the gmail.send scope nothing is stored or sent
`proposeSendMail` SHALL return `scope_missing` and store nothing when the sender's connection is absent, in error or lacks `gmail.send`. The check MUST work in a transaction that sets only the workspace, through `mailbox_has_scope`, without reading the connection row as the approver. The handler MUST re-check on approval and, when the scope is gone, throw `StaleProposalError('scope-missing')`.

#### Scenario: DEC-62 a missing scope fails at proposal and at approval
- **GIVEN** a connection with only `gmail.readonly`, and another that had the send scope when proposed and lost it before approval
- **WHEN** `proposeSendMail` runs on the first, and the second proposal is approved
- **THEN** the first returns `scope_missing` with nothing stored, the second proposal ends `rejected` with reason `scope-missing` and its row stays `awaiting`, and a third proposal whose sender still holds the scope is approved by that sender through the real approve path and its row is `queued` (test: `apps/api/src/capabilities/decisions/send-mail.db.test.ts`)

### Requirement: DEC-63 Approval queues the mail and never sends it
`sendMailHandler` SHALL move the proposal's `awaiting` row to `queued` on the passed client, guarded by `status = 'awaiting'`, and MUST NOT send anything.

#### Scenario: DEC-63 approving queues one row and sends nothing
- **GIVEN** a pending send-mail proposal
- **WHEN** it is approved, approved again, and in another run the unit rolls back after the handler
- **THEN** one `queued` row exists after the first two, and the row is still `awaiting` after the rollback (test: `apps/api/src/capabilities/decisions/send-mail.test.ts`)

### Requirement: DEC-66 Approval re-checks the sender and the recipients
`sendMailHandler` MUST throw `StaleProposalError('sender-not-approver')` and queue nothing when the approver (`decided_by`) is not the outbox row's sender, so nobody sends from another member's mailbox. It MUST re-check the recipients on approval and, when any is no longer a contact, throw `StaleProposalError('recipient-unknown')` and queue nothing.

#### Scenario: DEC-66 another member cannot approve a send from my mailbox
- **GIVEN** a pending proposal made by an AI actor to send from member M's mailbox
- **WHEN** member N approves it
- **THEN** the answer is 409 `stale` with reason `sender-not-approver`, the proposal is `rejected` and its row is not `queued` (test: `apps/api/src/capabilities/decisions/send-mail.db.test.ts`)

#### Scenario: DEC-66 a deleted contact makes the approval stale
- **GIVEN** a pending proposal to `ann@x.com` and that contact then deleted
- **WHEN** the sender approves it
- **THEN** the answer is 409 `stale` with reason `recipient-unknown`, the proposal is `rejected` and its row is not `queued` (test: `apps/api/src/capabilities/decisions/send-mail.db.test.ts`)

### Requirement: DEC-67 Outbound mail is tenant-isolated and fixed by the database
`outbound_mail` SHALL have `workspace_id`, forced row-level security, an audit trigger, one row per proposal, a transition trigger as in the design (status moves forward only; a same-status update only blanks text on a finished row or nulls `from_user_id` on a user delete), and no delete grant; the app role MUST NOT change `to_emails`, `from_user_id` or `proposal_id`. `mailbox_has_scope` MUST return false for another workspace.

#### Scenario: DEC-67 isolation and guards hold
- **GIVEN** queued rows in workspaces A and B
- **WHEN** the app role reads as A, as B and with no workspace set, calls `mailbox_has_scope` as A for B's connected member, and tries to update `to_emails`, move `sent` back to `queued`, blank the body of a `queued` row, delete a row and insert a second row for one proposal, and the owner deletes a user who has a `queued` row
- **THEN** each workspace sees only its own rows, no workspace sees nothing, the function returns false, each attempted change is rejected, and the user delete succeeds with that row's `from_user_id` null and its status unchanged (test: `apps/api/src/capabilities/decisions/send-mail.db.test.ts`)

### Requirement: SAF-10 Every recipient must be an existing contact
`guardRecipients` SHALL accept a send only when every To, Cc and Bcc address, read from inside `<...>` (or the bare address), trimmed and lower-cased, equals the email of a contact in the caller's workspace. It SHALL return `VerifiedRecipients` and nothing else on success.

#### Scenario: SAF-10 contacts pass whatever the case or display name
- **GIVEN** a contact `ann@x.com`
- **WHEN** `guardRecipients` runs for `Ann Lee <ANN@x.com>` and for ` ann@x.com `
- **THEN** both return ok with the one address `ann@x.com` (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-11 One stranger refuses the whole send
`guardRecipients` MUST return `recipient_not_contact` for the whole send when any address is not a contact, and the error MUST NOT contain an address.

#### Scenario: SAF-11 a stranger among contacts refuses everything
- **GIVEN** a contact `ann@x.com` and no contact `eve@y.com`
- **WHEN** `guardRecipients` runs for `[ann@x.com, eve@y.com]`
- **THEN** it returns `recipient_not_contact`, no verified recipients, and the error text holds no address (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-12 Cc and Bcc are checked like To
`guardRecipients` SHALL apply the same rule to Cc and Bcc.

#### Scenario: SAF-12 a stranger in Cc or Bcc is refused
- **GIVEN** a contact `ann@x.com`
- **WHEN** `guardRecipients` runs with To `ann@x.com` and Cc `eve@y.com`, then with Bcc `eve@y.com`
- **THEN** both return `recipient_not_contact` (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-13 Malformed or smuggled addresses are invalid
`guardRecipients` SHALL return `invalid_request`, without a lookup, for an empty entry, a line break, a comma or semicolon, more than one `<` or `>`, an `@` in the display name, an address that is not `local@domain`, no recipient, more than 5 distinct addresses in total, or a missing or malformed actor.

#### Scenario: SAF-13 smuggling forms are refused before any lookup
- **GIVEN** a lookup that records its calls
- **WHEN** `guardRecipients` runs for `ann@x.com, eve@y.com`, `"eve@y.com" <ann@x.com>`, `ann@x.com` followed by a line break and `Bcc: eve@y.com`, an empty list, six addresses, no actor and an `agent` actor with no id
- **THEN** each returns `invalid_request` and the lookup was never called (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-14 No way around the guard
`guardRecipients` and `proposeSendMail` MUST have no option, flag or actor that skips the check, and MUST treat `person`, `agent` and `system` actors alike.

#### Scenario: SAF-14 an override key or an agent actor changes nothing
- **GIVEN** a stranger `eve@y.com` and an actor of kind `agent`
- **WHEN** `proposeSendMail` runs with that actor, and again with an extra key `skipRecipientCheck: true`
- **THEN** the first returns `recipient_not_contact`, the second `invalid_request`, and nothing is stored (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-15 A refusal is audited without address text
A refusal with `recipient_not_contact` SHALL write one `audit_events` row (table `send_guard`, the actor passed to the guard, the reason as changed column) in its own committed transaction, so it persists when the caller's transaction rolls back, and no address or mail text MUST be stored or logged.

#### Scenario: SAF-15 a refused send leaves one audit row even when the caller rolls back
- **GIVEN** a stranger `eve@y.com`, and a person actor and an `agent` actor each with an id
- **WHEN** `proposeSendMail` is refused for each actor inside a workspace transaction that then rolls back
- **THEN** two `audit_events` rows exist for table `send_guard` with reason `recipient_not_contact`, one recorded as `person` and one as `agent` with their ids, and no column of either holds `eve@y.com` (test: `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts`)

### Requirement: SAF-16 The guard fails closed
`guardRecipients` MUST return `unavailable` and nothing verified when the contact lookup throws, and MUST NOT return ok when the audit insert of a refusal throws.

#### Scenario: SAF-16 lookup and audit failures never allow a send
- **GIVEN** a lookup that throws, and a stranger with an audit insert that throws
- **WHEN** `guardRecipients` runs in each case
- **THEN** each returns `unavailable` and never ok (test: `apps/api/src/capabilities/decisions/recipient-guard.test.ts`)

### Requirement: SAF-17 Proposal and approval use the guard
`proposeSendMail` and `sendMailHandler` SHALL decide recipients only through `guardRecipients`. `proposeSendMail` SHALL store in `outbound_mail.to_emails` only the normalised addresses the guard returned, and `sendMailHandler` SHALL pass those stored addresses to the guard, so a contact deleted before approval makes the approval stale with `recipient-unknown`.

#### Scenario: SAF-17 both entry points call the guard on one stored form
- **GIVEN** a contact `ann@x.com` and a spy on `guardRecipients`
- **WHEN** `proposeSendMail` runs with To `Ann Lee <ANN@x.com>`, then the contact is deleted and the sender approves
- **THEN** the stored `to_emails` equals `['ann@x.com']`, the guard ran in both steps and received `ann@x.com` at approval, the approval is rejected `recipient-unknown`, and the row stays `awaiting` (test: `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts`)

### Requirement: SAF-18 Contacts are per workspace
The guard MUST count only contacts of the caller's workspace, and with no workspace set it MUST return `unavailable` without a lookup, so every send is refused.

#### Scenario: SAF-18 another workspace's contact does not count
- **GIVEN** a contact `ann@x.com` in workspace B only
- **WHEN** the guard runs as workspace A, and then with no workspace set, using the real lookup and the app role
- **THEN** the first returns `recipient_not_contact` and the second `unavailable`, and neither returns ok (test: `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts`)

### Requirement: SAF-19 A failed check at approval leaves the proposal pending
`sendMailHandler` SHALL reject the proposal as stale (`recipient-unknown`) only on `recipient_not_contact`; on `unavailable` or `invalid_request` it MUST throw a non-stale error so the proposal stays `pending`, nothing is queued and the approve route answers 503.

#### Scenario: SAF-19 a lookup outage at approval does not reject the proposal
- **GIVEN** a pending send proposal to the contact `ann@x.com` and a contact lookup that throws at approval
- **WHEN** the sender approves
- **THEN** the answer is 503 `handler_failed`, the proposal is still `pending` and the outbox row still `awaiting` (test: `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts`)

### Requirement: DEC-70 Queued mail is sent from the sender's Gmail and marked sent
`deliverQueued` SHALL pass each claimed `queued` `outbound_mail` row's stored `to_emails` through the #218 recipient guard (guardRecipients) just before the sender, send the guard's verified recipients through the `GmailSender` for its sender and, on success, set `sent`, `sent_at` and `finished_at`. It MUST claim the row (`queued` to `sending`, guarded by `status = 'queued'`) in a committed transaction before calling the sender.

#### Scenario: DEC-70 a queued row is sent once and marked sent
- **GIVEN** one `queued` row and a sender that succeeds
- **WHEN** `deliverQueued` runs twice
- **THEN** the guard is called once with the row's `to_emails` before the sender, the sender is called once with the guard's verified recipients and the row's subject and body, and the row is `sent` with `sent_at` and `finished_at` set (test: `apps/api/src/capabilities/decisions/delivery.test.ts`)

### Requirement: DEC-71 A pass sends at most 20 rows per workspace and survives a failing workspace
`runDeliveryTick` SHALL take workspaces from `list_outbound_mail_workspaces()`, and `deliverQueued` SHALL send at most 20 rows per workspace per pass in `(queued_at, id)` order. An error in one workspace MUST NOT stop the others and MUST NOT log mail text. With no sender configured, `runDeliveryTick` SHALL still run `maintainOutbox` for every listed workspace and send nothing.

#### Scenario: DEC-71 the cap holds and one workspace's error does not stop the others
- **GIVEN** 25 queued rows in workspace A, one queued row in workspace B, and a pass for A that throws unexpectedly
- **WHEN** `runDeliveryTick` runs, then `deliverQueued` runs for A alone with a working sender, then `runDeliveryTick` runs with no sender
- **THEN** B's row is sent, the logged error holds the workspace id but no subject or body, the A-only pass handles exactly 20 rows in `(queued_at, id)` order and leaves 5 `queued`, and the no-sender tick runs `maintainOutbox` for each listed workspace and sends nothing (test: `apps/api/src/capabilities/decisions/delivery.test.ts`)

### Requirement: DEC-72 The send scope and recipients are checked again and fail closed
`deliverQueued` MUST re-check the sender's `gmail.send` scope before claiming a row. A false answer, or a row whose `from_user_id` is null, SHALL mark the row `failed` with `scope-missing` and send nothing; a thrown check MUST leave the row `queued` and send nothing. A guard answer `recipient_not_contact` SHALL mark the row `failed` with `recipient-unknown`; a guard answer `unavailable` or a thrown guard MUST leave the row `queued`; in both cases the sender MUST NOT be called.

#### Scenario: DEC-72 a lost scope or a stranger fails the row and a broken check holds it
- **GIVEN** queued rows whose scope check returns false, whose scope check throws, with a null `from_user_id`, whose recipient is not a contact, and whose contact lookup throws
- **WHEN** `deliverQueued` runs
- **THEN** the first and third are `failed` with `scope-missing` (the third without a scope check), the fourth is `failed` with `recipient-unknown`, the second and fifth are still `queued`, and the sender is never called (test: `apps/api/src/capabilities/decisions/delivery.test.ts`)

### Requirement: DEC-73 Delivery is at most once and failures carry a code
A sender failure SHALL mark the row `failed` with the sender's kebab-case code (`token-failed`, `send-rejected`, `send-unavailable`, `invalid-message`) and never be retried. A row left in `sending` MUST NOT be sent again, and two concurrent passes MUST send a row at most once.

#### Scenario: DEC-73 a failure is final and concurrent passes send once
- **GIVEN** one row whose sender answers `send-rejected`, one row left in `sending`, and one `queued` row claimed by two concurrent passes
- **WHEN** `deliverQueued` runs on all
- **THEN** the first is `failed` with `send-rejected` and not retried on a second pass, the `sending` row is untouched and never sent, and the third is sent once (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-74 Gmail messages are well formed
The Gmail `GmailSender` SHALL send plain-text UTF-8 mail with the subject RFC 2047 encoded when it is not printable ASCII, each encoded word at most 75 characters, and the message base64url encoded as `raw`. It MUST return `invalid-message` without a request when an address holds a CR or LF, and `token-failed`, `send-rejected` or `send-unavailable` for a token failure, a 4xx, or a 5xx or network error, never throwing.

#### Scenario: DEC-74 subject encoding and error mapping
- **GIVEN** a fake fetch and the subjects `Hello` and a non-ASCII subject longer than 75 encoded characters, and an address with a line break
- **WHEN** `GmailSender` sends, with the token step failing once and the Gmail step answering 400, then 503
- **THEN** the ASCII subject is unchanged, the other becomes `=?UTF-8?B?` words that decode to the original, the address case makes no request, and the failures map to `token-failed`, `send-rejected` and `send-unavailable` (test: `apps/api/src/capabilities/decisions/gmail-sender.test.ts`)

### Requirement: DEC-75 Rows that will never be sent are closed
`maintainOutbox` SHALL close an `awaiting` row whose proposal is `rejected` as `failed` with `not-approved`, and a `queued` or `sending` row 7 days after `queued_at` as `failed` with `abandoned`, setting `finished_at`; a closed row MUST NOT be sent.

#### Scenario: DEC-75 rejected and stale rows close
- **GIVEN** an `awaiting` row of a rejected proposal, a `queued` row queued 8 days ago, a `sending` row queued 8 days ago and a `queued` row queued 1 day ago
- **WHEN** `maintainOutbox` runs twice
- **THEN** the first three are `failed` with `not-approved`, `abandoned` and `abandoned`, the last stays `queued`, and the second run changes nothing (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-76 Undecided send proposals expire after 30 days
`maintainOutbox` SHALL reject every `pending` `send-mail` proposal older than 30 days with `reject_reason = 'expired'` and no `decided_by`, guarded by `status = 'pending'`; it MUST NOT touch younger send proposals or other action classes. The app role MUST NOT be able to decide a proposal without `decided_by` unless it is a `send-mail` proposal older than 30 days rejected with `expired` and `decided_at` set.

#### Scenario: DEC-76 old pending send proposals expire
- **GIVEN** pending send-mail proposals created 31 and 5 days ago, an old pending `stage_move` proposal and an approved old send proposal
- **WHEN** `maintainOutbox` runs twice, and the app role then rejects with no `decided_by`: an old pending send proposal with reason `no`, the 5-day send proposal with `expired`, and the old `stage_move` proposal with `expired`
- **THEN** only the 31-day send proposal is `rejected` with `expired`, the others are unchanged, the second run changes nothing, and all three direct updates are refused with 23514 (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-77 Decided send summaries are redacted after 30 days
`redact_decided_send_proposals(interval)` SHALL replace the `summary` of decided `send-mail` proposals decided longer ago than the interval with the fixed text `Send email (text removed after 30 days)`, only in the current workspace, and MUST leave other proposals alone. The app role MUST NOT be able to change a `summary` directly.

#### Scenario: DEC-77 only old decided send summaries are redacted
- **GIVEN** a send proposal decided 31 days ago, one decided 5 days ago, a pending one, an old non-send proposal, and an old send proposal in another workspace
- **WHEN** the function runs as the first workspace, and the app role then updates a summary directly
- **THEN** only the 31-day proposal has the fixed summary, the rest are unchanged, the function returns 1, and the direct update is rejected (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-78 Outbox text is cleared only after its summary is redacted, and the workspace stays listed
`maintainOutbox` SHALL set `subject` and `body` to null on `sent` or `failed` rows finished over 30 days ago only when their proposal's summary is already redacted. `list_outbound_mail_workspaces()` MUST include a workspace while any redaction, purge, expiry, close or delivery is pending.

#### Scenario: DEC-78 purge waits for redaction and listing follows the work
- **GIVEN** a `sent` row finished 31 days ago whose proposal was decided 20 days ago, then the same row after its proposal is 31 days past decision, and a second workspace with nothing pending
- **WHEN** the purge statement runs on its own, then `maintainOutbox` runs, reading the listing function at each stage
- **THEN** the lone purge clears nothing and the workspace is listed, `maintainOutbox` redacts the summary before clearing subject and body, and afterwards the workspace is no longer listed while the idle workspace never was (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-79 Every send is audited and tenant-isolated
Every status change of an `outbound_mail` row made by delivery SHALL be audited (ADR-0010) with the system actor and without subject or body values. The redaction function MUST act only on the current workspace and the listing function MUST return workspace ids only; with no workspace set `maintainOutbox` and `deliverQueued` see no rows. Both definer functions MUST raise 42501 when their owner cannot bypass RLS, never returning an empty result.

#### Scenario: DEC-79 audit and isolation
- **GIVEN** queued rows in workspaces A and B
- **WHEN** `deliverQueued` runs as A, then with no workspace set, then both definer functions are called after their owner is switched to a role without bypassrls (in a rolled-back transaction)
- **THEN** A's row is `sent` with audit rows for the claim and the mark naming the system actor and no mail text, B's row is untouched, the run with no workspace changes nothing, and both function calls raise 42501 (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: CAP-72 A proposal whose source mail is removed loses its quote and, if pending, is rejected
`removeProposalQuotes` SHALL, for current-workspace proposals with `source_type` `message` whose `source_id` is a given key (item uuid or `account:messageid`), set `evidence_quote` null and `quote_removed_at`, and reject those still `pending` with reason `source-removed` (only where `status` is `pending`). Decided proposals MUST keep status and decision; a second run MUST change 0 rows; the app role MUST NOT change `evidence_quote` directly, set it null, or set `reject_reason` `source-removed`.

#### Scenario: CAP-72 a pending proposal is rejected, a decided one only loses its quote
- **GIVEN** in workspace A a pending proposal stored under mail `m1`'s source id `a@x.test:msg1` and an `approved` one stored under `m1`'s uuid, a pending one from mail `m2`, and a pending one from `m1` in workspace B
- **WHEN** `removeProposalQuotes` runs as A with both keys of `m1` twice, and as `mycrm_app` three direct updates on A's `m2` proposal set `evidence_quote` to other text, set it null with `quote_removed_at`, and reject it with `reject_reason` `source-removed`
- **THEN** A's pending `m1` proposal is `rejected` with `reject_reason` stored as `source-removed` (read back from the row) and quote null, the approved one keeps its status and decision with quote null, the `m2` proposal and B's are untouched, the second run changes 0 rows, and each of the three direct updates fails and leaves the `m2` proposal pending with its quote (test: `apps/api/src/capabilities/decisions/remove-quotes.db.test.ts`)

### Requirement: PLN-13 A level above the plan is refused with 403 plan_limit
`PUT /settings/autonomy` SHALL answer 403 `plan_limit` and write nothing when the level is `do_silently` and `entitlements` of the workspace's plan does not allow it; `off`, `suggest` and `do_and_tell` MUST be accepted on every plan without reading the plan.

#### Scenario: PLN-13 free refuses do_silently and pro accepts it
- **GIVEN** an admin of a free workspace and an admin of a pro workspace
- **WHEN** each sends PUT `merge` `do_silently`
- **THEN** the free admin gets 403 `plan_limit` with no row and no audit event, the pro admin gets 200 (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

#### Scenario: PLN-14 lowering is always allowed and needs no plan read
- **GIVEN** a free workspace with `merge` stored at `do_silently` and a plan read that fails
- **WHEN** the admin sends PUT `merge` `suggest`, then `do_and_tell`, then `off`
- **THEN** each answers 200 and the stored level follows (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

#### Scenario: PLN-15 an unreadable plan answers 503
- **GIVEN** a plan read that fails
- **WHEN** an admin sends PUT `merge` `do_silently`
- **THEN** the answer is 503 `unavailable` and no row is written (test: `apps/api/src/capabilities/decisions/routes.test.ts`)

### Requirement: PLN-16 admit caps a stored level at the plan's highest level
`admit` SHALL read the stored level and the workspace plan in the same statement and, when the stored level is above the plan's highest allowed level, MUST use that highest level, for people, agents and agent tokens; an unknown or missing plan counts as `free`, and a failing read MUST refuse with `unavailable`.

#### Scenario: PLN-16 a stored do_silently on free runs as do_and_tell
- **GIVEN** `merge` stored at `do_silently` and a plan of `free`, `pro`, then `gold` and null
- **WHEN** `admit` runs for an agent each time
- **THEN** free, gold and null answer run with `notify: true` and level `do_and_tell`, pro answers run with `notify: false` (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

#### Scenario: PLN-17 defaults are not capped and a read failure refuses
- **GIVEN** a free workspace with no rows, then a query that throws
- **WHEN** `admit` runs for `read` as an agent
- **THEN** the first answer is run with level `do_silently` and the second is refuse `unavailable` (test: `apps/api/src/capabilities/decisions/admit.test.ts`)

#### Scenario: PLN-18 a downgrade never leaves more autonomy on
- **GIVEN** a pro workspace with `merge` at `do_silently` whose plan is then set to `free` directly in the database, with no lowering
- **WHEN** `admit` runs for `merge`
- **THEN** it answers run with `notify: true` (test: `apps/api/src/capabilities/decisions/plan-cap.db.test.ts`)

### Requirement: PLN-19 lowerStoredLevels lowers only this workspace's levels above the plan
`lowerStoredLevels(client, workspaceId, plan)` SHALL set every stored `do_silently` of that workspace to `do_and_tell` when the plan does not allow `do_silently`, set `updated_by` to null, change no other row and return the number lowered; for a plan that allows it, it MUST change nothing.

#### Scenario: PLN-19 only the downgraded workspace's rows are lowered
- **GIVEN** workspaces A and B, each with `merge` at `do_silently` and `stage_move` at `suggest`
- **WHEN** `lowerStoredLevels` runs for A with `free`, then for A with `pro`
- **THEN** the first returns 1 and A's `merge` is `do_and_tell`, the second returns 0, A's `stage_move` and all of B's rows are unchanged (test: `apps/api/src/capabilities/decisions/plan-cap.db.test.ts`)

### Requirement: CAP-80 Removing a mail's source text scrubs proposal payloads
`removeProposalPayloads` SHALL, for current-workspace `message` proposals whose `source_id` or `payload.items[*].sourceId` is a given key (item uuid or `account:messageid`), replace `payload` with `{"kind": <kind>, "sourceRemoved": true}` in every status and reject those still `pending` with reason `source-removed`. Other statuses MUST keep their decision. A second run, no workspace or an empty list MUST change 0 rows.

#### Scenario: CAP-80 payloads are scrubbed in every status and only pending rows are rejected
- **GIVEN** in workspace A mail `m1` with source id `a@x.test:msg1`, a pending `memory.facts` proposal stored under that source id with fact quotes, a `done` one under `m1`'s uuid, an `approved` `custom_field_backfill` proposal whose first item is from `m2` and whose second item has `sourceId` `a@x.test:msg1`, a pending proposal from `m2`, and a pending one from `m1` in workspace B
- **WHEN** `removeProposalPayloads` runs as A with both keys of `m1` twice, then with no workspace set and with an empty list
- **THEN** the three matching A payloads read back as the tombstone with no quote or fact text anywhere in the row's payload, the pending one is `rejected` with `reject_reason` `source-removed`, the `done` and `approved` ones keep their status and decision, the `m2` and B proposals are untouched, and the second, unset and empty runs change 0 rows (test: `apps/api/src/capabilities/decisions/remove-payloads.db.test.ts`)

### Requirement: CAP-81 Only the removal may change a proposal payload
`mycrm_app` MUST NOT change `proposals.payload`, and the transition guard SHALL refuse any payload change other than the tombstone written by the removal function.

#### Scenario: CAP-81 direct payload edits and a wrong tombstone are refused
- **GIVEN** a pending proposal with a `memory.facts` payload in workspace A
- **WHEN** `mycrm_app` updates `payload` to new text and to the tombstone, and the table owner updates `payload` to other text and to a tombstone with a different `kind`
- **THEN** the two `mycrm_app` updates fail with SQLSTATE `42501`, the two owner updates fail with SQLSTATE `23514`, and the payload is unchanged (test: `apps/api/src/capabilities/decisions/remove-payloads.db.test.ts`)

### Requirement: CAP-82 A mailbox purge and a sender exclusion scrub payloads
Purging a mailbox and adding an `address` or `domain` exclusion SHALL also scrub the payloads of proposals from the matched mail, in the same transaction, using the same matching and keys as the quote removal (CAP-73, CAP-74); other mail's payloads MUST stay.

#### Scenario: CAP-82 purge and exclusion scrub the matching payloads
- **GIVEN** pending `memory.facts` proposals with fact quotes from mail of `a@x.test` (stored under its `account:messageid` source id), of `ann@big.test` (stored under its uuid) and of `b@x.test`
- **WHEN** `purgeMailboxData` runs for `a@x.test` and an `address` rule for `Ann@Big.test` is added, both with the real removers
- **THEN** the first two proposals have the tombstone payload and are `rejected` with `source-removed`, and the `b@x.test` proposal keeps its payload and stays pending (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`)

### Requirement: CAP-83 A failed payload scrub rolls back and leaks nothing
`removeProposalPayloads` MUST raise SQLSTATE 42501 when its function owner is neither superuser nor `bypassrls`, a failure MUST roll back the purge or exclusion so payloads, held mail and the rule are unchanged, and no mail text MAY be logged.

#### Scenario: CAP-83 a function owner without bypassrls fails the purge and the exclusion
- **GIVEN** a held mail item of `a@x.test` and a pending proposal whose payload quotes it, with `decisions_remove_proposal_payloads` owned by a role with neither superuser nor `bypassrls`, and a console spy
- **WHEN** `purgeMailboxData` with the real removers runs in a transaction, and an `address` rule for the sender is added
- **THEN** each fails with SQLSTATE `42501`, after rollback the payload text, the pending status, the held item and its cursor exist and no rule is stored, and nothing written to the console contains the quote text (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`)

### Requirement: CAP-84 A removal racing an approval never leaves mail text
The removal MUST wait for the proposal row lock, so a removal that overlaps an approval scrubs the finished row; a proposal is never left pending with its text.

#### Scenario: CAP-84 a removal during an approval scrubs the result
- **GIVEN** a pending `memory.facts` proposal from mail `m1`, and a transaction that has locked it with `select ... for update` to approve it
- **WHEN** `removeProposalPayloads` starts on another connection for `m1`'s keys, and the approving transaction then sets the proposal `done` and commits
- **THEN** the removal completes after the commit, the proposal is `done` (not rejected) with the tombstone payload, and no column of the proposal holds the fact quotes (test: `apps/api/src/capabilities/decisions/remove-payloads.db.test.ts`)

### Requirement: MTG-45 Deleting a transcript also deletes the quotes copied into proposals
On transcript delete a decisions-owned definer function SHALL set `evidence_quote` null with `quote_removed_at` on that workspace's proposals citing the transcript and reject the `pending` ones with `source-removed`; decided ones keep their status. Such a proposal MUST NOT hold transcript text in `payload`. Other sources and workspaces MUST stay unchanged, and if the function fails (42501 included) the delete MUST roll back.

#### Scenario: MTG-45 pending proposals are rejected, decided ones lose their quote, and no transcript text remains
- **GIVEN** transcript T1 in workspace A with a pending and an approved `memory.facts` proposal citing it (each fact holding T1's id and a start second), a proposal citing a message with T1's id as source id, a proposal of workspace B with that source id, and transcript T2 that no proposal cites
- **WHEN** the uploader deletes T1 and T2, and then the table owner updates the approved proposal's `payload`
- **THEN** both deletes succeed without SQLSTATE 23514, the pending proposal is `rejected` with reason `source-removed` and the approved one stays `approved`, both have `evidence_quote` null and `quote_removed_at` set, neither `evidence_quote` nor `payload` of any proposal contains T1's segment text, the message and B proposals are unchanged, the audit rows hold no quote text, and the `payload` update fails with SQLSTATE 23514
- Test: `apps/api/src/capabilities/meetings/evidence-delete.db.test.ts`

#### Scenario: MTG-45 a function owner without bypass keeps the transcript and its quotes
- **GIVEN** a transcript with a pending proposal citing it, and the decisions function owned by a role with neither superuser nor `bypassrls`
- **WHEN** the uploader deletes the transcript
- **THEN** the delete fails with SQLSTATE 42501, and the transcript, its segments, its evidence and the pending proposal with its quote are unchanged
- Test: `apps/api/src/capabilities/meetings/evidence-delete.db.test.ts`
