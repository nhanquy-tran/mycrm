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
An AI-written value SHALL NOT be stored without complete evidence: `quote`, `model`, `task`, `confidence`, `source_type` and `source_id` MUST be non-blank and non-null, `confidence` MUST be between 0 and 1, and `source_type` MUST be one of `message`, `event`, `transcript` or `note`; the database SHALL enforce this.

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
