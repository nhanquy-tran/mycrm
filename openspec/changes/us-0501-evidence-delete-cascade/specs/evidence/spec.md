## Purpose

The evidence ledger stores every AI-written field value with the evidence behind it (ADR-0004). This change makes deleting a record also delete its evidence rows and source quotes, so personal data from mail does not outlive the record.

## ADDED Requirements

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
