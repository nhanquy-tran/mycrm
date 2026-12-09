## Purpose

The evidence ledger stores every AI-written field value with the evidence behind it (ADR-0004). This change makes deleting a record also delete its evidence rows and source quotes, so personal data from mail does not outlive the record.

## ADDED Requirements

### Requirement: EVD-60 A security-definer function deletes a record's evidence
The database SHALL have a function `evidence_delete_for_record()` that is `security definer` with an empty `search_path`, is not executable by `mycrm_app` or public, and is attached as an `after delete` row trigger on `contacts` and `companies`; `mycrm_app` MUST still have no delete grant on `field_values`.

#### Scenario: EVD-60 the function is definer-only and the app role still cannot delete directly
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_proc` for `evidence_delete_for_record`, `has_function_privilege` for `mycrm_app`, the triggers on `contacts` and `companies`, and as `mycrm_app` runs a direct `delete from field_values`
- **THEN** the function has `prosecdef` true and an empty `search_path`, `mycrm_app` cannot execute it, both tables have the `after delete` trigger, and the direct delete fails with SQLSTATE 42501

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
- **THEN** there are two `audit_events` rows with `table_name` `field_values`, operation `delete`, actor kind `person` and actor id P, whose `row_id` values are the two row ids and whose columns hold no quote text

### Requirement: EVD-64 Deletion is scoped to the record's workspace
The evidence delete SHALL match on the deleted row's `workspace_id` as well as `record_table` and `record_id`.

#### Scenario: EVD-64 another workspace's rows with the same record id survive
- **GIVEN** a contact in workspace A and, inserted by the table owner, a `field_values` row in workspace B with the same `record_table` and `record_id`
- **WHEN** the contact is deleted in A
- **THEN** A's rows for it are gone and B's row remains

### Requirement: EVD-65 The record delete fails closed
If deleting the evidence rows fails, the record delete MUST roll back, so a record is never deleted while its quotes remain.

#### Scenario: EVD-65 a failing evidence delete keeps the record and its rows
- **GIVEN** a contact with `field_values` rows and a temporary `before delete` trigger on `field_values` that raises
- **WHEN** the contact is deleted as the app role
- **THEN** the delete fails, the contact still exists and its `field_values` rows are unchanged

### Requirement: EVD-66 A record without evidence deletes normally
Deleting a contact or company with no `field_values` rows SHALL succeed and write no `field_values` audit event.

#### Scenario: EVD-66 deleting a record with no evidence succeeds
- **GIVEN** a contact with no `field_values` rows
- **WHEN** it is deleted as the app role
- **THEN** the delete succeeds and no `audit_events` row for `field_values` exists

### Requirement: EVD-67 Workspace deletion still works
Deleting a workspace SHALL remove its records and their evidence rows without error.

#### Scenario: EVD-67 deleting a workspace removes its evidence through the cascade
- **GIVEN** workspace A with a contact and a company, each with `field_values` rows
- **WHEN** the table owner deletes workspace A
- **THEN** the delete succeeds and no `contacts`, `companies` or `field_values` row for A remains
