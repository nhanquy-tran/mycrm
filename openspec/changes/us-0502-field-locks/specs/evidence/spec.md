## Purpose

The evidence capability stores every AI-written field value with its evidence and every person's edit, and decides which value wins: a person's edit always stays over later AI writes (ADR-0004).

## ADDED Requirements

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
