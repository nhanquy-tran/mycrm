## Purpose

The evidence capability stores every AI-written field value with its evidence (ADR-0004) and holds values below the confidence threshold in a review queue instead of writing them.

## ADDED Requirements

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
