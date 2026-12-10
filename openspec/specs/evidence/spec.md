# evidence Specification

## Purpose
The evidence ledger stores every AI-written field value together with the evidence that backs it — the source object, quote, model, task, time and confidence — so a member can check any value in one click (ADR-0004). This capability delivers the ledger table and the store that writes and reads it.

## Requirements

### Requirement: EVD-01 Field values table with forced RLS and audit
The database SHALL have a `field_values` table with a `workspace_id` tenant column, row-level security enabled and forced, a select and an insert policy for the app role `mycrm_app`, grants to `mycrm_app`, and the ADR-0010 `audit_row_change` trigger.

#### Scenario: EVD-01 migration creates the table with forced RLS, grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `field_values`, `has_table_privilege('mycrm_app', 'field_values', <privilege>)` for select, insert, update and delete, and the audit coverage check
- **THEN** the table has `relrowsecurity` and `relforcerowsecurity` true, `mycrm_app` has select and insert but not update or delete, and the table is not reported as missing its audit trigger

### Requirement: EVD-02 Every AI-written value requires complete evidence in the database
An AI-written value SHALL NOT be stored without complete evidence: `quote`, `model`, `task`, `confidence`, `source_type` and `source_id` MUST be non-blank and non-null, `confidence` MUST be between 0 and 1, and `source_type` MUST be one of `message`, `event`, `transcript` or `note`; the database SHALL enforce this. The only exception is a `quote` deleted because its source mail was purged or excluded: it MAY be null, and only together with `quote_removed_at`.

#### Scenario: EVD-02 an insert missing any evidence column fails
- **GIVEN** a workspace A and a complete evidence row
- **WHEN** the table owner inserts a row missing `quote`, then `model`, then `task`, then `confidence`, then `source_type`, then `source_id`, one column at a time
- **THEN** each insert fails with SQLSTATE 23502 and no such row exists

#### Scenario: EVD-02 out-of-range confidence and an unknown source type fail, a complete row succeeds
- **GIVEN** a workspace A
- **WHEN** the table owner inserts a row with `confidence` 1.5, a row with `source_type` `web`, and a complete row with `confidence` 0.9 and `source_type` `message`
- **THEN** the first two fail with SQLSTATE 23514 and only the complete row exists

### Requirement: EVD-03 The store writes and reads evidence-backed values
`insertValue` SHALL store one value for a record field with its `source_type`, `source_id`, `quote`, `model`, `task`, `confidence` and `created_at`, and `listValues` SHALL return that field's values newest first; each insert SHALL be audited with its actor.

#### Scenario: EVD-03 the store writes and reads an evidence-backed value newest first
- **GIVEN** a workspace A, a record id R and field `email`, and an actor `system`
- **WHEN** `insertValue` writes two values for `(contacts, R, email)`, the second with `confidence` 0.9, and `listValues` then reads `(contacts, R, email)`
- **THEN** the two rows are returned newest first with the second insert's `value`, `quote`, `model`, `task`, `source_type` and `source_id` intact and its `confidence` equal to the number `0.9` (not a string), and each insert produced one `field_values` audit event with actor kind `system`

### Requirement: EVD-04 Missing evidence and store failures fail closed
`insertValue` MUST reject a value whose `quote`, `model`, `task`, `confidence`, `source_type` or `source_id` is missing or blank, a non-uuid `record_id` or a `record_table` outside `RECORD_TABLES`, before any query; a database failure SHALL reject without writing a row.

#### Scenario: EVD-04 missing evidence and a bad record id are rejected before any query
- **GIVEN** a workspace A and a store whose pool `connect` is a spy
- **WHEN** `insertValue` is called with a blank `quote`, then `model`, then `task`, then `source_id`, a missing `confidence`, a missing `source_type`, a `record_id` of `nope` and a `record_table` of `deals`
- **THEN** every call rejects, `connect` was never called, and no `field_values` row or audit event exists

#### Scenario: EVD-04 a store failure rejects with no row
- **GIVEN** a workspace A and a pool whose `connect` rejects
- **WHEN** `insertValue` is called with a complete value
- **THEN** the call rejects with the pool's error and no `field_values` row exists

### Requirement: EVD-05 Evidence is isolated per workspace
Rows in `field_values` SHALL be visible and writable only within their workspace under row-level security; `workspace_id` MUST come from the workspace context, not caller input.

#### Scenario: EVD-05 another workspace and no workspace see nothing
- **GIVEN** rows for workspaces A and B, connected as the app role `mycrm_app`
- **WHEN** acting as A it selects `field_values`, inserts a row with B's `workspace_id`, and with no workspace set selects `field_values`
- **THEN** A sees only its rows, the B insert fails with SQLSTATE 42501, and the unset selection returns zero rows

### Requirement: EVD-06 The ledger is append-only for the app role
`mycrm_app` SHALL have no update or delete policy or grant on `field_values`, and an update or delete by `mycrm_app` MUST fail.

#### Scenario: EVD-06 the app role cannot update or delete a value
- **GIVEN** a row in workspace A, connected as the app role `mycrm_app`
- **WHEN** it updates the row's `value` and deletes the row
- **THEN** both fail with SQLSTATE 42501 and the row is unchanged

### Requirement: EVD-50 The API returns the newest evidence for a record field
`GET /evidence/value?recordTable=&recordId=&field=` SHALL return `{ value }` where `value` is the newest `field_values` row for that record field in the caller's workspace as `FieldEvidenceView` (value, quote, model, task, sourceType, confidence as a number, createdAt), or `null` when none exists. It MUST be readable by every role, send `cache-control: no-store`, and take the workspace from the session.

#### Scenario: EVD-50 the route returns the newest value with its evidence
- **GIVEN** a viewer in workspace A and a store with two values for `(contacts, R, email)`, the newer with confidence 0.9
- **WHEN** the viewer requests the route for `(contacts, R, email)`, and then for a field with no values
- **THEN** the first answer is 200 with the newer value's quote, model, task, sourceType, `confidence` 0.9 and createdAt and `cache-control: no-store`, and the second is 200 `{ value: null }`

### Requirement: EVD-51 Invalid queries and failures answer with a status
A missing or blank `field`, a `field` over 100 characters, a `recordTable` outside the store's record table list or a non-uuid `recordId` MUST answer 400 `invalid_request` before any query; no session MUST answer 401; a store failure MUST answer 503 `unavailable` with no evidence in the body.

#### Scenario: EVD-51 bad queries answer 400 without a query and a store failure answers 503
- **GIVEN** a member and a store that counts calls
- **WHEN** the member requests with no `field`, a blank `field`, `recordTable=deals` and `recordId=nope`, then with a valid query while the store rejects, then with no session
- **THEN** the four bad requests answer 400 `invalid_request` and the store is not called, the failing one answers 503 `unavailable`, and the unauthenticated one answers 401

### Requirement: EVD-52 Evidence is isolated per workspace
The route MUST return only the caller's workspace's evidence; another workspace's record MUST read as `{ value: null }`.

#### Scenario: EVD-52 another workspace's evidence is not returned
- **GIVEN** a stored value for record R in workspace A and a member of workspace B
- **WHEN** the member of B requests `(contacts, R, email)`
- **THEN** the answer is 200 `{ value: null }` and the body contains nothing of A's quote

### Requirement: EVD-53 The route reads the real ledger under row-level security
The route SHALL read through the evidence store inside the workspace context, so a stored value comes back with its confidence as a number.

#### Scenario: EVD-53 a value written to the ledger is read back through the route
- **GIVEN** the migrated database and a value inserted for workspace A with confidence 0.9
- **WHEN** a member of A requests it through the app, and a member of B requests the same ids
- **THEN** A's answer carries the quote and `confidence` 0.9 as a number, and B's is `{ value: null }`

### Requirement: EVD-54 The popover shows quote, model, time and confidence
The contact detail view SHALL have a "Why?" button beside `firstName`, `lastName`, `email`, `phone` and `title`, and the company detail view beside `name` and `domain`, each requesting that property name as `field`. When clicked, it SHALL load the evidence and show the quote, the model, the time and the confidence as a whole percent, when the evidence value equals the displayed value. A null (removed) quote SHALL show "Source removed" instead, with the model, time and confidence.

#### Scenario: EVD-54 clicking Why? shows the evidence
- **GIVEN** a contact detail whose email is `ana@acme.test` and a client returning evidence for it with quote "reach me at ana@acme.test", model `m1`, confidence 0.9
- **WHEN** the member clicks "Why?" beside the email
- **THEN** the client was called with `(contacts, <id>, email)`, the popover shows the quote, `m1`, a date and time, and "90%", and the button has `aria-expanded` true (test: `apps/web/src/SourcePopover.test.tsx`)

#### Scenario: CAP-90 a removed quote shows Source removed in the popover
- **GIVEN** a contact detail whose email is `ana@acme.test`, evidence with value `ana@acme.test`, quote null, `quoteRemoved` true, model `m1`, confidence 0.9, and a second case with evidence whose value is `old@acme.test` and quote null
- **WHEN** the member clicks "Why?" in each case
- **THEN** the first popover shows "Source removed", `m1` and "90%", with no `blockquote`; the second shows "No AI source recorded for this value." (test: `apps/web/src/SourcePopover.test.tsx`)

#### Scenario: CAP-91 the evidence client passes a null quote through
- **GIVEN** a fake `fetch` answering 200 with a value whose `quote` is null and `quoteRemoved` true, and a history page with an AI entry whose quote is null
- **WHEN** the client's `value` and `history` are called
- **THEN** both return ok with the null quote intact and nothing throws (test: `apps/web/src/api.test.ts`)

### Requirement: EVD-55 A value without matching evidence says so
When the ledger has no value, its newest value is `null`, empty or blank, the displayed field is empty, or the two differ after trimming, the popover MUST show "No AI source recorded for this value." and MUST NOT show a quote. An empty displayed field MUST NOT trigger a request.

#### Scenario: EVD-55 no evidence, a mismatch, a null value and an empty field show no AI source
- **GIVEN** a contact detail and four cases: a client returning `null`; evidence whose value is `old@acme.test` while the field shows `new@acme.test`; evidence whose value is `null` while the `phone` field is empty; and an empty `title` field with a client that counts calls
- **WHEN** the member clicks "Why?" in each case
- **THEN** all four show "No AI source recorded for this value.", none shows a quote, and the empty `title` case makes no client call

### Requirement: EVD-56 Quotes render as plain text
The popover MUST render the quote as text only, never as HTML, markdown or a link.

#### Scenario: EVD-56 a quote containing markup is shown literally
- **GIVEN** evidence whose quote is `<img src=x onerror=alert(1)> [link](http://evil.test)`
- **WHEN** the member opens the popover
- **THEN** the quote text appears literally, with no `img` element and no link in the popover

### Requirement: EVD-57 A failed load shows an alert and can be retried or closed
A failed request MUST show an inline alert with Retry inside the popover without breaking the page; Retry SHALL request again; Escape or a second click on the button MUST close the popover.

#### Scenario: EVD-57 a failed load shows Retry, and Escape closes
- **GIVEN** a client that fails once and then returns evidence
- **WHEN** the member opens the popover, clicks Retry, then presses Escape
- **THEN** an alert shows first, the evidence shows after Retry, and the popover is gone after Escape

### Requirement: EVD-58 The evidence client maps results and never throws
`createEvidenceApi` SHALL call the route with `credentials: "same-origin"` and map 200 to the value (or null), 400, 401 and 503 to an error result, and a network failure to an error result.

#### Scenario: EVD-58 the client maps statuses to results
- **GIVEN** a fake `fetch` answering 200 with a value, 200 with `null`, 400, 401, 503 and a rejected promise
- **WHEN** the client is called for each
- **THEN** it returns ok with the value, ok with null, and an error result for the other four, and never throws

### Requirement: EVD-60 A security-definer function deletes a record's evidence
The database SHALL have a function `evidence_delete_for_record()` that is `security definer` with an empty `search_path`, is not executable by `mycrm_app` or public, and is attached as an `after delete` row trigger on `contacts`, `companies`, `deals`, `tasks` and `notes` and on every table in the exported `RECORD_TABLES` list; `mycrm_app` MUST still have no delete grant on `field_values`.

#### Scenario: EVD-60 the function is definer-only, on every records table, and the app role still cannot delete directly
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_proc` for `evidence_delete_for_record`, `has_function_privilege` for `mycrm_app`, the triggers on `contacts`, `companies`, `deals`, `tasks`, `notes` and each table in `RECORD_TABLES` (imported from the evidence capability's `index.ts`), and as `mycrm_app` runs a direct `delete from field_values`
- **THEN** the function has `prosecdef` true and an empty `search_path`, `mycrm_app` cannot execute it, each of those tables has an `after delete` row trigger calling it and `pipeline_stages` has none, and the direct delete fails with SQLSTATE 42501

### Requirement: EVD-61 Deleting a contact deletes its evidence rows
Deleting a contact SHALL delete every `field_values` row for that contact (`record_table` `contacts`, its id, any field) in the same transaction, and no other row.

#### Scenario: EVD-61 deleting a contact removes its values and quotes only
- **GIVEN** workspace A with contacts C1 and C2, and `field_values` rows for C1 (two fields) and for C2
- **WHEN** acting as the app role in A the test deletes C1
- **THEN** no `field_values` row for C1 remains and the rows for C2 are unchanged

### Requirement: EVD-62 Deleting a company deletes its evidence rows only
Deleting a company SHALL delete every `field_values` row for that company (`record_table` `companies`) and MUST NOT delete the evidence of contacts linked to it.

#### Scenario: EVD-62 deleting a company removes its values and keeps its contacts' values
- **GIVEN** a company K with values, and a contact linked to K with values
- **WHEN** acting as the app role the test deletes K
- **THEN** K's `field_values` rows are gone, the contact exists with a null `company_id`, and the contact's `field_values` rows remain

### Requirement: EVD-63 Evidence deletes are audited
Each `field_values` row removed by a record delete SHALL produce one `audit_events` delete event for `field_values` with the record delete's actor, and the event MUST NOT contain the quote or value.

#### Scenario: EVD-63 each deleted evidence row has one audit event with the person actor
- **GIVEN** a contact with two `field_values` rows and a person actor P
- **WHEN** the contact is deleted as P
- **THEN** there are two `audit_events` rows with `table_name` `field_values`, operation `delete`, actor kind `person` and actor id P (taken from `app.actor_kind` / `app.actor_id`, not `system`, although the function runs as its owner), whose `row_id` values are the two row ids and whose columns hold no quote text

### Requirement: EVD-64 Deletion is scoped to the record's workspace
The evidence delete SHALL match on the deleted row's `workspace_id` as well as `record_table` and `record_id`.

#### Scenario: EVD-64 another workspace's rows with the same record id survive
- **GIVEN** a contact in workspace A and, inserted by the table owner, a `field_values` row in workspace B with the same `record_table` and `record_id`
- **WHEN** the contact is deleted in A
- **THEN** A's rows for it are gone and B's row remains

### Requirement: EVD-65 The record delete fails closed
If deleting the evidence rows fails, the record delete MUST roll back, so a record is never deleted while its quotes remain. The function MUST check that its owner is a superuser or has `bypassrls` before deleting and SHALL raise SQLSTATE 42501 otherwise, because under forced RLS a non-bypass owner's delete would match no rows without error.

#### Scenario: EVD-65 a failing evidence delete keeps the record and its rows
- **GIVEN** a contact with `field_values` rows and a temporary `before delete` trigger on `field_values` that raises
- **WHEN** the contact is deleted as the app role
- **THEN** the delete fails, the contact still exists and its `field_values` rows are unchanged

#### Scenario: EVD-65 an owner that does not bypass RLS makes the record delete fail
- **GIVEN** a contact with `field_values` rows and, inside a test transaction, a role created with `nobypassrls` and `nosuperuser` that is made the owner of `evidence_delete_for_record`
- **WHEN** the contact is deleted as the app role in that transaction
- **THEN** the delete fails with SQLSTATE 42501, the contact still exists and its `field_values` rows are unchanged (the transaction is rolled back afterwards, restoring the owner)

### Requirement: EVD-66 A record without evidence deletes normally
Deleting a contact or company with no `field_values` rows SHALL succeed and write no `field_values` audit event.

#### Scenario: EVD-66 deleting a record with no evidence succeeds
- **GIVEN** a contact with no `field_values` rows
- **WHEN** it is deleted as the app role
- **THEN** the delete succeeds and no `audit_events` row for `field_values` exists

### Requirement: EVD-68 Deals, tasks and notes delete their evidence, including through cascades
Deleting a deal, task or note SHALL delete its own `field_values` rows (`record_table` `deals`, `tasks` or `notes`) in the same transaction, and a task or note removed by the foreign-key cascade of a deal, contact or company delete SHALL have its `field_values` rows deleted too, each with one audit event carrying the record delete's actor.

#### Scenario: EVD-68 deleting a deal removes its evidence and its cascaded tasks' and notes' evidence
- **GIVEN** a deal D with a task T and a note N linked to it, and `field_values` rows (inserted by the table owner) for D, T and N and for another deal D2
- **WHEN** acting as the app role with person actor P the test deletes D
- **THEN** no `field_values` row for D, T or N remains, D2's rows are unchanged, and each removed row has one `audit_events` delete event for `field_values` with actor kind `person` and actor id P

#### Scenario: EVD-68 deleting a contact removes its cascaded tasks' and notes' evidence and keeps its deal's
- **GIVEN** a contact C with a task T and a note N linked to it, a deal D whose `contact_id` is C, and `field_values` rows for C, T, N and D
- **WHEN** acting as the app role the test deletes C
- **THEN** the rows for C, T and N are gone, D exists with a null `contact_id` and D's `field_values` rows remain

### Requirement: EVD-67 Workspace deletion still works
Deleting a workspace SHALL remove its records (contacts, companies, deals, tasks and notes) and their evidence rows without error.

#### Scenario: EVD-67 deleting a workspace removes its evidence through the cascade
- **GIVEN** workspace A with a contact, a company, a deal, a task and a note, each with `field_values` rows
- **WHEN** the table owner deletes workspace A
- **THEN** the delete succeeds and no `contacts`, `companies`, `deals`, `tasks`, `notes` or `field_values` row for A remains

### Requirement: EVD-20 Person edits table with forced RLS, append-only grants and audit
The database SHALL have a `person_edits` table with a `workspace_id` tenant column, row-level security enabled and forced, select and insert policies for `mycrm_app`, no update or delete grant, and the ADR-0010 `audit_row_change` trigger.

#### Scenario: EVD-20 migration creates the table with forced RLS, grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `person_edits`, `has_table_privilege('mycrm_app', 'person_edits', <privilege>)` for select, insert, update and delete, and the audit coverage check
- **THEN** the table has `relrowsecurity` and `relforcerowsecurity` true, `mycrm_app` has select and insert but not update or delete, and the table is not reported as missing its audit trigger

### Requirement: EVD-21 A person's edit is stored with its editor
`recordPersonEdit` SHALL store one edit for a record field with the new value (null allowed) and `edited_by` set from the person actor, and each insert SHALL be audited with that actor. Deleting the editor's user MUST NOT be blocked and MUST NOT remove the edit; `edited_by` SHALL become null.

#### Scenario: EVD-21 a person edit is stored with the editor and audited
- **GIVEN** a workspace A, a user U who is a person actor, a record id R and field `phone`
- **WHEN** `recordPersonEdit` stores the value `+49 30 1234` for `(contacts, R, phone)` as U
- **THEN** one `person_edits` row exists with that value and `edited_by` U, and one `person_edits` audit event exists with actor kind `person` and id U

#### Scenario: EVD-21 deleting the editor's user keeps the edit and its lock
- **GIVEN** a person edit `+49 30 1234` for `(contacts, R, phone)` by user U, then a later AI value for the same field
- **WHEN** user U's `users` row is deleted and `getWinningValue` reads the field
- **THEN** the user delete succeeds, the `person_edits` row remains with `edited_by` null, and the result is `+49 30 1234` with `source` `person` and `editedBy` null

### Requirement: EVD-22 The winning value is the person's edit, else the newest AI value
`getWinningValue` SHALL return the newest person edit for a field if one exists, however new or confident any AI value is, otherwise the newest AI value with `source` `ai`, otherwise `null`.

#### Scenario: EVD-22 a person edit beats a later confident AI value, else the newest AI value wins, else none
- **GIVEN** for `(contacts, R, email)` an AI value `a@old.example`, then a person edit `a@new.example`, then a later AI value `a@ai.example` with confidence 0.99 written by `insertValue`; for `(contacts, R, phone)` two AI values and no person edit; and no values for `(contacts, R, title)`
- **WHEN** `getWinningValue` reads `email`, `phone` and `title`
- **THEN** `email` returns `a@new.example` with `source` `person` and `a@ai.example` is still stored in `field_values`, `phone` returns the newer AI value with `source` `ai`, and `title` returns `null`

### Requirement: EVD-23 Only a person can replace a person's edit
A later person edit by the same or another person SHALL replace the earlier one as the winner; AI values written after it MUST NOT.

#### Scenario: EVD-23 a second person's edit replaces the first and stays over AI
- **GIVEN** a person edit by user U1, then a person edit by user U2 for the same field, then a later AI value
- **WHEN** `getWinningValue` reads the field
- **THEN** it returns U2's value with `source` `person` and `editedBy` U2, and both person edits remain stored

### Requirement: EVD-24 Clearing a field is a lock
A person edit with a null value SHALL win as an empty value, and a later AI value MUST NOT refill the field.

#### Scenario: EVD-24 a cleared field stays empty after an AI write
- **GIVEN** an AI value for `(contacts, R, title)`, then a person edit with value null, then a later AI value
- **WHEN** `getWinningValue` reads the field
- **THEN** it returns `source` `person` with `value` null

### Requirement: EVD-25 Bad input and store failures fail closed
`recordPersonEdit` MUST reject a non-uuid `workspaceId` or `record_id`, a blank `field`, a `record_table` outside `RECORD_TABLES` or an actor that is not a person, before any query; a database failure in either function SHALL reject, and `getWinningValue` MUST NOT fall back to an AI value.

#### Scenario: EVD-25 invalid input is rejected before any query
- **GIVEN** a workspace A and a store whose pool `connect` is a spy
- **WHEN** `recordPersonEdit` is called with a `record_id` of `nope`, then a blank `field`, then `record_table` `deals`, then actor kind `agent`, then actor kind `system`
- **THEN** every call rejects, `connect` was never called, and no `person_edits` row or audit event exists

#### Scenario: EVD-25 a read failure rejects instead of returning the AI value
- **GIVEN** an AI value for a field and a pool whose `connect` rejects
- **WHEN** `getWinningValue` reads the field
- **THEN** the call rejects with the pool's error and returns no value

### Requirement: EVD-26 Person edits are isolated per workspace
Rows in `person_edits` SHALL be visible and writable only within their workspace under row-level security; `workspace_id` MUST come from the workspace context.

#### Scenario: EVD-26 another workspace and no workspace see nothing
- **GIVEN** edits for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects `person_edits`, inserts a row with B's `workspace_id`, and with no workspace set selects `person_edits`
- **THEN** A sees only its rows, the B insert fails with SQLSTATE 42501, and the unset selection returns zero rows

### Requirement: EVD-27 Person edits are append-only for the app role
`mycrm_app` SHALL have no update or delete policy or grant on `person_edits`, and an update or delete by `mycrm_app` MUST fail.

#### Scenario: EVD-27 the app role cannot update or delete a person edit
- **GIVEN** a row in workspace A, connected as `mycrm_app`
- **WHEN** it updates the row's `value` and deletes the row
- **THEN** both fail with SQLSTATE 42501 and the row is unchanged

### Requirement: EVD-28 Concurrent edits resolve deterministically
When two person edits of one field commit concurrently, both SHALL be stored and the winner MUST be the one with the greater `(created_at, id)`, the same on every read.

#### Scenario: EVD-28 two concurrent edits are both kept and one wins stably
- **GIVEN** a workspace A and two person actors
- **WHEN** both call `recordPersonEdit` for the same field at the same time, then `getWinningValue` is read twice
- **THEN** two `person_edits` rows exist and both reads return the value of the row with the greater `(created_at, id)`

### Requirement: EVD-29 Deleting a record deletes its person edits
When a record row with the `evidence_delete_for_record()` trigger from #96 is deleted (`contacts`, `companies`, `deals`, `tasks`, `notes`), the same transaction SHALL delete that record's `person_edits` rows through `evidence_delete_for_record()`, each delete SHALL be audited, the function MUST keep its existing `field_values` delete, rows of other records or workspaces MUST stay, and `mycrm_app` MUST still have no delete grant on `person_edits`.

#### Scenario: EVD-29 deleting a contact deletes its person edits with an audit event
- **GIVEN** contact R in workspace A with a person edit and an AI value, contact S and company C in A each with a person edit, and a `person_edits` row in workspace B with `record_id` R
- **WHEN** a member of A deletes contact R as `mycrm_app` under `withWorkspace`, and then deletes company C
- **THEN** R's `person_edits` and `field_values` rows are gone, one `person_edits` delete audit event per removed edit exists with actor kind `person`, C's `person_edits` rows are gone too, S's and B's rows remain, `has_table_privilege('mycrm_app', 'person_edits', 'delete')` is false, and `pg_get_functiondef` of `evidence_delete_for_record` still contains the `field_values` delete

### Requirement: EVD-30 A field's value history is returned newest first with evidence and person edits
`GET /records/:table/:id/fields/:field/history` SHALL return the field's AI-written values (`field_values`) and person edits (`person_edits`) merged newest first, in keyset pages on `(created_at, id)` with a `next` cursor and `cache-control: no-store`. An entry with `kind` `ai` SHALL have `value`, `sourceType`, `sourceId`, `quote`, `model`, `task`, `confidence` (a number) and `createdAt`; an entry with `kind` `person` SHALL have `value`, `editedBy` and `createdAt` and no quote or model.

#### Scenario: EVD-30 history merges AI values and person edits newest first
- **GIVEN** a contact with, for `email` in time order, an AI value, a person edit (inserted directly into `person_edits`), then a later AI value, and one AI value for `phone`
- **WHEN** a member requests the `email` history
- **THEN** the response is 200 with three `email` entries newest first: `ai` with its evidence and a numeric `confidence`, `person` with `editedBy` and no `quote`, `model` or `confidence`, then `ai`; `next` null; and the header `cache-control: no-store`

#### Scenario: EVD-30 history pages across both tables without repeats and a bad cursor answers 400
- **GIVEN** three AI values and two person edits for `email`, interleaved in time, and `limit=2`
- **WHEN** the member follows `next` until it is null, then sends a cursor whose time is `2026-12-09 10:00:00+00` (not the UTC microsecond form) and one whose id is not a uuid
- **THEN** the pages hold 2, 2 and 1 distinct entries in `(created_at, id)` descending order, and both bad cursors answer 400 `invalid_cursor` without a query

### Requirement: EVD-31 Invalid input and store failures have a clear answer
The route SHALL answer 404 `not_found` for a non-uuid `:id`, a `:table` other than `contacts` or `companies` and a `:field` outside that table's fields, 400 `invalid_request` for a bad `limit`, 400 `invalid_cursor` for a malformed cursor, 401 without a session and 503 `unavailable` on a database failure, and SHALL run no query for the 404 and 400 cases.

#### Scenario: EVD-31 bad id, table, field and limit answer 404 and 400 without a query
- **GIVEN** a signed-in member and a pool whose `connect` is a spy
- **WHEN** the route is called with id `nope`, table `deals`, field `salary`, and `limit=0`
- **THEN** the first three answer 404, `limit=0` answers 400, and `connect` was never called for the 404 cases

#### Scenario: EVD-31 a database failure answers 503 and no session answers 401
- **GIVEN** a pool whose `connect` rejects
- **WHEN** a signed-in member requests a history, and a request without a session does the same
- **THEN** the first answers 503 `unavailable` with no entries, the second answers 401

### Requirement: EVD-32 Viewers can read history
The route SHALL be readable by every signed-in role, including `viewer`.

#### Scenario: EVD-32 a viewer reads a history
- **GIVEN** a viewer session and one `email` value
- **WHEN** the viewer requests the `email` history
- **THEN** the response is 200 with that entry

### Requirement: EVD-33 History is isolated per workspace and empty when nothing exists
The route SHALL return only rows of the session's workspace, from both `field_values` and `person_edits`, and SHALL answer 200 with an empty page for a record with no values.

#### Scenario: EVD-33 another workspace's values and a record with none give an empty page
- **GIVEN** workspace B has an `email` AI value and an `email` person edit for record R, and workspace A has none, connected as `mycrm_app`
- **WHEN** a member of A requests the `email` history of R, and of a record id that does not exist
- **THEN** both answer 200 with `items` empty and `next` null

### Requirement: EVD-34 The web client maps history responses
`createEvidenceApi` SHALL return the page on 200 and an error result with a message on 400, 404 and 503, and MUST NOT throw on a network failure.

#### Scenario: EVD-34 the client maps 200, 404, 503 and a network failure
- **GIVEN** a fake `fetch`
- **WHEN** `history` is called and the fetch answers 200, 404, 503, then rejects
- **THEN** the results are ok with the page, then an error with a message each, and nothing throws

### Requirement: EVD-35 The history panel shows entries, empty and error states
`ValueHistoryPanel` SHALL list each AI entry's value, confidence, model, source type, time and quote and each person entry's value, "Edited by a person" and time, offer "Load more" while `next` is set, show "No values for this field yet." when empty, and show an alert with Retry on a failed first load. An AI entry whose quote is null SHALL show "Source removed" in place of the quote, with no quote element, and keep its value, confidence, model, source type and time.

#### Scenario: EVD-35 the panel lists entries and loads more
- **GIVEN** a client returning a person entry and an AI entry with a `next` cursor, then one more AI entry
- **WHEN** the panel opens and the member clicks "Load more"
- **THEN** it shows the person entry with its value and "Edited by a person" and no confidence, the AI entry with value, confidence as a percentage, model, source type and quote, then three entries, and no "Load more" button (test: `apps/web/src/ValueHistoryPanel.test.tsx`)

#### Scenario: EVD-35 the panel shows a retryable error and the empty state
- **GIVEN** a client that first fails, then returns an empty page
- **WHEN** the panel opens and the member clicks Retry
- **THEN** an alert with Retry is shown first, then "No values for this field yet." (test: `apps/web/src/ValueHistoryPanel.test.tsx`)

#### Scenario: CAP-92 a removed quote shows Source removed in the history
- **GIVEN** a client returning an AI entry with quote null and one with quote "kept text"
- **WHEN** the panel opens
- **THEN** the first entry shows "Source removed", its value, confidence, model and source type and no `blockquote`; the second shows "kept text" in a `blockquote` (test: `apps/web/src/ValueHistoryPanel.test.tsx`)

### Requirement: EVD-36 Detail pages open the panel per field
The contact and company detail pages SHALL show a "History" button next to the "Why?" button on contact `firstName`, `lastName`, `email`, `phone`, `title` and company `name`, `domain` that opens the panel for that field, requesting the same `field` key as the "Why?" button, and closes any other open panel.

#### Scenario: EVD-36 the History button on a contact field opens that field's panel
- **GIVEN** the contact detail page with a fake client
- **WHEN** the member clicks "History" on `firstName`, then on `phone`
- **THEN** the history client was asked for `firstName` then `phone`, the same keys the "Why?" buttons on those rows send, and only the `phone` panel is shown

### Requirement: EVD-37 Quoted mail text is shown as text
The panel MUST render `quote` and `value` as plain text, never as HTML.

#### Scenario: EVD-37 a quote containing markup is not interpreted
- **GIVEN** an entry whose quote is `<img src=x onerror=alert(1)><b>hi</b>`
- **WHEN** the panel renders it
- **THEN** the literal text is visible and the document contains no `img` or `b` element from it

### Requirement: EVD-38 A field is keyed by its record view property name
`field_values.field` and `person_edits.field` SHALL hold the contact or company view property name (`firstName`, `lastName`, `email`, `phone`, `title`, `name`, `domain`), the key the history route and the source popover both request; the history route MUST answer 404 for a column name such as `first_name`. Writes are enforced by #118's allow-list; until it lands only #68 and this route read these keys and nothing writes person edits.

#### Scenario: EVD-38 a value stored under firstName is found by that key and not by the column name
- **GIVEN** an AI value and a person edit stored for contact R with field `firstName`
- **WHEN** a member requests the history of `firstName`, then of `first_name`
- **THEN** the first answers 200 with both entries, the second answers 404 `not_found`

### Requirement: EVD-70 One field allow-list per record table, keyed by view property name
The evidence capability SHALL export `RECORD_FIELDS`, mapping each table in `RECORD_TABLES` (`contacts`, `companies`, `deals`) to its allowed fields named as the record view properties (`firstName`, not `first_name`).

#### Scenario: EVD-70 the allow-list names the view properties of each table
- **GIVEN** the exported `RECORD_FIELDS` and `RECORD_TABLES`
- **WHEN** the test reads them
- **THEN** every table in `RECORD_TABLES` has a list, `contacts` holds `firstName`, `lastName`, `email`, `phone`, `title` and `companyId`, `companies` holds `name` and `domain`, `deals` holds `name`, `stageId`, `companyId`, `contactId` and `amount`, and no field contains an underscore

### Requirement: EVD-71 insertValue and recordPersonEdit reject fields outside the list
`insertValue` and `recordPersonEdit` MUST reject a field not in `RECORD_FIELDS`, naming table and field, before any query and writing nothing. Only `insertValue` and the transaction `findValue` (oldest row matching field, source id, value, or null) also accept `fact:<predicate>` (trimmed, lower-case, 1-60 chars, no control characters). Only `recordPersonEdit`, `getWinningValue` and a transaction's `insertValue` also accept `custom.<key>` (`^[a-z][a-z0-9_]{0,39}$`). Others MUST reject both.

#### Scenario: EVD-71 a snake_case or unknown field is rejected and a listed field is accepted
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` and `recordPersonEdit` are called for `(contacts, R, first_name)` and `(contacts, R, nickname)`, then for `(contacts, R, firstName)`
- **THEN** the first four calls reject with an error naming the table and field and run no query, and the last two store one row each
- Test: `apps/api/src/capabilities/evidence/field-allowlist.test.ts`

#### Scenario: EVD-71 a fact field is accepted by insertValue and findValue only and malformed ones are rejected
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` on an evidence transaction is called for `(contacts, R, fact:job title)` with value `Buyer` and source `m1`, then for `fact:`, `fact:Job Title` and a 61-character predicate; `findValue` in the same transaction looks up `(fact:job title, m1, Buyer)` and `(fact:job title, m1, CEO)`; and `recordValue`, `recordPersonEdit`, `getWinningValue` and `listValues` are called for `(contacts, R, fact:job title)`
- **THEN** the first insert stores one row, the next three reject with an error naming the table and field and run no query, `findValue` returns the stored row for `Buyer` and null for `CEO`, and the four other methods reject with an error naming the table and field, run no query and write no row or review item
- Test: `apps/api/src/capabilities/evidence/fact-field.db.test.ts`

#### Scenario: EVD-71 a custom field is accepted by the transaction insertValue only
- **GIVEN** a workspace A and a contact R
- **WHEN** `insertValue` on an evidence transaction is called for `(contacts, R, custom.industry)` with an AI value and full evidence, then for `custom.Bad Key`; the pool-form `insertValue`, `findValue` and `recordValue` are called for `custom.industry`; and `getWinningValue` is called for it
- **THEN** the first insert stores one row, `custom.Bad Key` and the pool-form and other calls reject with an error naming the table and field and run no query, and the winner read returns the stored AI value with its quote
- Test: `apps/api/src/capabilities/evidence/field-allowlist.test.ts`

### Requirement: EVD-40 Review items table with forced RLS and audit
The database SHALL have a `review_items` table with a `workspace_id` tenant column, row-level security enabled and forced, select and insert policies for `mycrm_app`, select and insert grants only, and the ADR-0010 `audit_row_change` trigger.

#### Scenario: EVD-40 migration creates review_items with forced RLS, grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class` for `review_items`, `has_table_privilege('mycrm_app', 'review_items', <privilege>)` for select, insert, update and delete, and the audit coverage check
- **THEN** the table has `relrowsecurity` and `relforcerowsecurity` true, `mycrm_app` has select and insert but not update or delete, and the table is not reported as missing its audit trigger

### Requirement: EVD-41 A held value requires complete evidence in the database
A row in `review_items` MUST have non-blank `quote`, `model`, `task`, `source_id`, a `confidence` between 0 and 1 and a `source_type` of `message`, `event`, `transcript` or `note`; the database SHALL enforce this.

#### Scenario: EVD-41 an incomplete or out-of-range review row fails
- **GIVEN** a workspace A and a complete review row
- **WHEN** the table owner inserts it missing `quote`, `model`, `task`, `source_id`, `source_type` or `confidence` one at a time, then with `confidence` 1.5, then complete
- **THEN** the missing-column inserts fail with SQLSTATE 23502, the out-of-range insert fails with 23514, and only the complete row exists

### Requirement: EVD-42 Values at or above the threshold are written, below it are queued
`recordValue` SHALL write a value whose `confidence` is greater than or equal to the threshold (default 0.75, or `options.threshold`, which may only raise it) to the ledger and nothing to `review_items`, and SHALL queue a value below the threshold in `review_items` with its full evidence and write nothing to the ledger.

#### Scenario: EVD-42 a value at the threshold is written to the ledger only
- **GIVEN** a workspace A, a record R and field `email`
- **WHEN** `recordValue` is called with `confidence` 0.75 and the default threshold, then with `confidence` 0.9
- **THEN** both return outcome `written`, the ledger holds both values with their evidence, and `review_items` is empty

#### Scenario: EVD-42 a value below the threshold is queued and never written
- **GIVEN** a workspace A, a record R and field `email`
- **WHEN** `recordValue` is called with `confidence` 0.7499 and the default threshold, and with `confidence` 0.85 and `threshold` 0.9
- **THEN** both return outcome `queued`, `review_items` holds two rows with the `value`, `quote`, `model`, `task`, `source_type`, `source_id` and `confidence` as given, the ledger has no rows for R, and each queue insert produced one `review_items` audit event with the caller's actor

### Requirement: EVD-43 Invalid input is rejected before any query
`recordValue` MUST reject a missing or blank evidence field, a `confidence` that is not a finite number in `[0,1]`, a `threshold` outside `[0.75, 1]`, a non-uuid `record_id` or `workspaceId`, or a `record_table` outside `RECORD_TABLES` before any query, queuing and writing nothing.

#### Scenario: EVD-43 invalid input is rejected with the pool untouched
- **GIVEN** a workspace A and a store whose pool `connect` is a spy
- **WHEN** `recordValue` is called with a blank `quote`, a missing `source_id`, `confidence` `NaN`, `confidence` 1.2, `threshold` 2, `threshold` 0.5, `record_id` `nope` and `record_table` `tasks` (deals join RECORD_TABLES with #118)
- **THEN** every call rejects, `connect` was never called, and no `review_items` or `field_values` row exists

### Requirement: EVD-44 Queueing is idempotent per source and task
Queueing SHALL be unique per `(workspace_id, record_table, record_id, field, source_type, source_id, task)`; a second queue of the same key MUST do nothing, keep the first row and return `duplicate: true`, also under two concurrent calls.

#### Scenario: EVD-44 a repeated low-confidence value queues one row
- **GIVEN** a workspace A and a queued value for `(contacts, R, email, message, M1, extract)`
- **WHEN** `recordValue` is called again with the same key and a different `value`
- **THEN** it returns outcome `queued` with `duplicate` true, one row exists and it holds the first `value`

#### Scenario: EVD-44 two concurrent identical queue calls leave one row
- **GIVEN** a workspace A and no queued value for a key
- **WHEN** two `recordValue` calls for the same key and a confidence below the threshold run at the same time
- **THEN** both resolve, exactly one returns `duplicate` false, and one row exists in `review_items`

### Requirement: EVD-45 Failures leave the value unwritten
If the database fails while `recordValue` routes a value, it MUST reject with no row in `review_items` or `field_values`; a failed queue insert MUST NOT fall through to a ledger write.

#### Scenario: EVD-45 a failed queue insert or connection rejects and writes nothing
- **GIVEN** a workspace A, a pool whose query fails on the `review_items` insert, and a second pool whose `connect` rejects
- **WHEN** `recordValue` is called with `confidence` 0.5 on the first pool and with `confidence` 0.9 on the second
- **THEN** both calls reject with the pool's error, and no `review_items` or `field_values` row exists

### Requirement: EVD-46 Review items are isolated per workspace
Rows in `review_items` SHALL be visible and writable only within their workspace under row-level security; `workspace_id` MUST come from the workspace context.

#### Scenario: EVD-46 another workspace and no workspace see nothing
- **GIVEN** review rows for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects `review_items`, inserts a row with B's `workspace_id`, and with no workspace set selects `review_items`
- **THEN** A sees only its rows, the B insert fails with SQLSTATE 42501, and the unset selection returns zero rows

### Requirement: EVD-47 The queue is append-only for the app role
`mycrm_app` MUST NOT be able to update or delete a `review_items` row.

#### Scenario: EVD-47 the app role cannot update or delete a review item
- **GIVEN** a row in workspace A, connected as `mycrm_app`
- **WHEN** it updates the row's `value` and deletes the row
- **THEN** both fail with SQLSTATE 42501 and the row is unchanged

### Requirement: EVD-48 Review items are listed newest first with keyset pages
`listReviewItems` SHALL return the workspace's items ordered by `(created_at, id)` descending in pages of at most 100 (default 50) with a cursor that continues after the last item, and MUST reject a malformed cursor or a `limit` outside 1..100 before any query.

#### Scenario: EVD-48 pages continue from the cursor and a bad cursor is rejected
- **GIVEN** a workspace A with five review items and a workspace B with one
- **WHEN** `listReviewItems` is called with `limit` 2, then with the returned cursor twice more, then with the cursor `not-a-cursor` and with `limit` 0 on a spy pool
- **THEN** the pages hold 2, 2 and 1 items, newest first, with no repeats and no item of B, the last `nextCursor` is null, and the bad cursor and limit reject with `connect` never called

### Requirement: EVD-49 Deleting a record deletes its held review items
`evidence_delete_for_record()` SHALL also delete the deleted record's `review_items` rows (for every table #96 attaches its delete trigger to) in its workspace, while still deleting its `field_values` and `person_edits` rows, in the same transaction as the record delete, each audited by the ADR-0010 trigger without the quote; `mycrm_app` MUST still have no delete grant on `review_items`.

#### Scenario: EVD-49 deleting a contact removes its held items only, audited
- **GIVEN** in workspace A contacts C and D each with a held review item and C with a ledger value and a `person_edits` row, and in workspace B a held item with C's `record_id`, connected as `mycrm_app`
- **WHEN** acting as A with actor `person` it deletes contact C
- **THEN** C's review item, ledger value and `person_edits` row are gone, D's item and B's item remain, the audit log has one `review_items` delete event for C's item with actor `person` and no quote text, and `has_table_privilege('mycrm_app', 'review_items', 'delete')` is false

### Requirement: CAP-70 A value's quote is deleted when its source mail is removed
`removeQuotesForSources` SHALL set `quote` null and `quote_removed_at` on current-workspace `field_values` and `review_items` rows with `source_type` `message` whose `source_id` is a given key (item uuid or `account:messageid`), changing nothing else; no workspace set or a second run MUST change 0 rows. Readers (field evidence, value history, review items, facts) SHALL return a removed quote as null, never text or an empty string, and the memory review MUST NOT propose from such evidence.

#### Scenario: CAP-70 removal nulls the quote, keeps the value and is idempotent
- **GIVEN** in workspace A mail `m1` with source id `a@x.test:msg1`, a field value stored under `m1`'s uuid and a review item stored under `a@x.test:msg1`, one field value from a note, and a field value from `m1` in workspace B
- **WHEN** `removeQuotesForSources` runs as A with both keys of `m1` twice, then with no workspace set, and the readers run: `listFieldEvidence`, the value history route, `listReviewItems`, the facts read, and a memory review whose only change cites a fact backed by the A field value
- **THEN** the first run nulls the quote of the two A mail rows and sets `quote_removed_at` with values unchanged, the note's quote, B's quote, the second run and the unset run change 0 rows, `listFieldEvidence` returns `quote` null and `quoteRemoved` true, the history, review-item and facts reads return `quote` null (not `""`), and the review creates no proposal (tests: `apps/api/src/capabilities/evidence/remove-quotes.db.test.ts`, `apps/api/src/capabilities/memory/review.db.test.ts`)

### Requirement: CAP-71 The database refuses any other change to a quote
`mycrm_app` MUST NOT be able to update a `field_values` or `review_items` quote directly, and a guard MUST refuse any update that is not the removal (quote to null with `quote_removed_at`, nothing else changed).

#### Scenario: CAP-71 direct quote edits and a null quote without a time are refused
- **GIVEN** a field value with a quote in workspace A, connected as `mycrm_app`
- **WHEN** it updates the quote to new text, it sets the quote null with `quote_removed_at`, and the table owner sets the quote null without `quote_removed_at`, and sets it null with `quote_removed_at` while also changing `value`
- **THEN** the two `mycrm_app` updates fail with SQLSTATE `42501`, the two owner updates fail with SQLSTATE `23514`, and the row is unchanged (test: `apps/api/src/capabilities/evidence/remove-quotes.db.test.ts`)

### Requirement: CAP-76 The evidence routes return a removed quote as null
`GET /evidence/value` and `GET /evidence/values` SHALL return a removed quote as `quote` null with `quoteRemoved` true, never text or an empty string, still returning the value, model, task, time and confidence; a row with its quote SHALL return `quoteRemoved` false.

#### Scenario: CAP-76 the value routes answer a null quote after removal
- **GIVEN** in workspace A two field values of one field from mail `m1` and `m2`, the newer from `m1`, and `removeQuotesForSources` run for both keys of `m1`
- **WHEN** a member calls `GET /evidence/value` and `GET /evidence/values` for that field
- **THEN** `/evidence/value` answers 200 with the `m1` value, `quote` null and `quoteRemoved` true, and `/evidence/values` lists the `m1` row the same way and the `m2` row with its quote and `quoteRemoved` false (test: `apps/api/src/capabilities/evidence/routes.db.test.ts`)

### Requirement: MTG-37 Evidence can carry the minute of a transcript quote
`field_values` SHALL have a nullable integer `start_seconds` (at least 0) and the evidence store SHALL accept and return it. `GET /evidence/value` and the `ai` entries of the field history SHALL return it as `startSeconds` (a number, or `null` when none). Rows written before this change MUST read as `null`, and a negative value MUST be refused.

#### Scenario: MTG-37 a transcript quote returns its start second and old rows return null
- **GIVEN** a `field_values` row with source type `transcript` and start second 754, an older mail row, and a negative start second
- **WHEN** a member reads `/evidence/value` and the history for both fields, and the store is asked to insert the negative value
- **THEN** the first returns `startSeconds` 754, the mail row returns `null`, and the insert fails with nothing stored
- Test: `apps/api/src/capabilities/evidence/start-seconds.db.test.ts`
