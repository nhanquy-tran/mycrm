## ADDED Requirements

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
