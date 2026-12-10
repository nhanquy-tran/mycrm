## Purpose

Import brings a person's existing spreadsheet or export into mycrm. This capability reads a CSV, maps its columns to contact, company and deal fields, and shows a dry-run preview of what would be created, updated or rejected before any record is written.

## ADDED Requirements

### Requirement: IMP-13 Batch and row tables are tenant data with forced RLS
The database SHALL have tables `import_batches` and `import_rows`, each with a `workspace_id` tenant column, row-level security enabled and forced, select, insert and delete policies and grants for `mycrm_app` (no update), an `-- owner: import` comment, the ADR-0010 audit trigger, `unique (batch_id, row_number)`, and a composite foreign key `(batch_id, workspace_id)` on delete cascade. Both tables cascade from `workspaces(id)`; batches also cascade from `created_by` (`users(id)`).

#### Scenario: IMP-13 migration creates both tables with forced RLS, grants, audit trigger and keys
- **GIVEN** all migrations have run
- **WHEN** the test reads `pg_class`, `has_table_privilege('mycrm_app', ...)`, the audit coverage check, the owner comments and the constraints
- **THEN** RLS is enabled and forced on both, `mycrm_app` has select, insert and delete and no update, both have their audit trigger and owner comment, deleting a batch deletes its rows, and deleting a workspace or the creating user deletes its batches and rows
- Test: `apps/api/src/capabilities/import/migration.test.ts`

### Requirement: IMP-14 A dry run stores a previewed batch and writes no records
`POST /import/dry-run` SHALL read the CSV, map it and store one batch with status `previewed`, `expires_at` 24 hours after `created_at`, the mapping, the counts of rows, creates, updates and errors, and one `import_rows` row per data row, and MUST NOT insert, update or delete any contact, company, deal, field value or evidence row.

#### Scenario: IMP-14 a three-row contacts file is previewed and records are unchanged
- **GIVEN** workspace A with one contact `ana@acme.com`, and a member's session
- **WHEN** the member posts a contacts CSV with rows for `ana@acme.com`, `new@acme.com` and a row with no first name, using the HubSpot template
- **THEN** the answer is 201 with status `previewed`, counts `{ rows: 3, create: 1, update: 1, error: 1 }` and `expires_at` 24 hours after creation; `import_batches` has one row and `import_rows` three with `created_by` the member; and the contacts, companies, deals, field values and evidence rows are exactly as before
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-15 Rows are matched to existing records by email, domain, or name and company
`matchExisting` SHALL be read-only and return the oldest existing record that matches, comparing lower-cased and trimmed values: a contact by `email`, a company by `domain`, a deal by `name` together with its company (found by company name); a row without its key, or whose company name finds no company, SHALL be a `create`, and a match SHALL be an `update` carrying `matched_record_id`.

#### Scenario: IMP-15 contacts, companies and deals match on their keys
- **GIVEN** a contact `Ana@Acme.com`, a company `Acme` with domain `acme.com`, and deals "Renewal" at Acme, "Renewal" with no company and "Pilot" at Acme
- **WHEN** dry runs are made for contacts ` ana@acme.com ` and `bob@acme.com` and a row with no email, companies `ACME.com`, `zed.io` and a row with no domain, and deals ("Renewal", "acme"), ("Renewal", no company), ("Renewal", "Unknown Co") and ("Pilot", "Acme")
- **THEN** the first contact, the `acme.com` company and the deals ("Renewal", "acme"), ("Renewal", no company) and ("Pilot", "Acme") are `update` with the matching ids, every other row is `create`, and no record row changed
- Test: `apps/api/src/capabilities/import/match.db.test.ts`

### Requirement: IMP-16 Bad rows and in-file duplicates are errors without cell text
A row that the row mapping reports, and a row whose match key repeats an earlier row of the same file, SHALL be stored with action `error` and a code (`duplicate_in_file` for the repeat) and no `data`, MUST NOT stop the other rows, and the code MUST NOT contain or log any cell text.

#### Scenario: IMP-16 a missing name and a repeated email become errors and the rest is kept
- **GIVEN** a contacts CSV with rows `Ana,ana@acme.com`, `Ann,ANA@acme.com`, `,x@acme.com` and `Bob,bob@acme.com`
- **WHEN** the dry run is stored
- **THEN** rows 1 and 4 are `create`, row 2 is `error` `duplicate_in_file`, row 3 is `error` `missing_required`, the error rows have null `data`, and no log line or error body contains `ana@acme.com`
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-17 The preview shows counts and the first 50 rows of each action
The dry run answer and `GET /import/batches/:id` SHALL return `{ id, object, status, expires_at, counts, preview }` with `preview.create`, `preview.update` and `preview.error` each holding at most the first 50 rows by `row_number`, with counts taken from the whole batch, and `cache-control: no-store`.

#### Scenario: IMP-17 sixty creates show fifty rows and a count of sixty, and GET returns the same
- **GIVEN** a CSV of 60 new contacts, 2 matching contacts and 3 invalid rows
- **WHEN** the member posts it and then reads the batch with `GET /import/batches/:id`
- **THEN** both answers have counts `{ rows: 65, create: 60, update: 2, error: 3 }`, `preview.create` has the rows 1 to 50 in order, `preview.update` has 2 items with `record_id`, `preview.error` has 3 items with only `row` and `code`, and the header `cache-control` is `no-store`
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-18 Members and admins may dry-run, and the write is admitted
The routes SHALL answer 401 without a session and 403 `forbidden` to a viewer, SHALL allow a member or an admin, and the dry run SHALL call the admission function for the person with action class `internal_write` before storing, answering 403 `not_admitted` and storing nothing when it does not run. For a person `admit` runs every class their role allows except `external_send` (autonomy levels govern AI and agent actions), so this refusal is a fail-closed guard that no person's request reaches today, and the scenario does not exercise it.

#### Scenario: IMP-18 no session, viewer, member and admin
- **GIVEN** workspace A with a viewer, a member and an admin
- **WHEN** a request is made with no session, then as the viewer, then as the member and as the admin
- **THEN** the answers are 401, 403 `forbidden` with no batch stored, 201 and 201
- Test: `apps/api/src/capabilities/import/routes.test.ts`

### Requirement: IMP-19 Bad requests are refused with a specific status and store nothing
The dry run SHALL answer 400 `invalid_request` for a body that is not JSON, an `object`, `template` or `overrides` value that is not allowed, or a `csv` that is not a string; 400 `invalid_mapping` when the mapping is refused; 400 with the reader's code for `empty`, `too_many_rows`, `malformed_csv` and `invalid_encoding`; and 413 `too_large` over the size limit; `GET` SHALL answer 404 `not_found` for a non-uuid id before any query; none of these SHALL answer 503 or store a batch.

#### Scenario: IMP-19 each bad request gets its status and leaves no batch
- **GIVEN** workspace A and a member's session
- **WHEN** the member posts `not json`, `{ "object": "orders", "csv": "a" }`, `{ "object": "contacts", "csv": 5 }`, an override to a target that does not exist, a CSV with an open quote, a header-only CSV, a CSV with 20,001 rows and a CSV over 10 MiB, then reads `GET /import/batches/not-a-uuid`
- **THEN** the statuses are 400 `invalid_request`, 400 `invalid_request`, 400 `invalid_request`, 400 `invalid_mapping`, 400 `malformed_csv`, 400 `empty`, 400 `too_many_rows`, 413 `too_large` and 404 `not_found`, and `import_batches` has no row
- Test: `apps/api/src/capabilities/import/routes.test.ts`

### Requirement: IMP-20 A batch is gone after 24 hours
`GET /import/batches/:id` SHALL answer 404 `expired` for a batch whose `expires_at` has passed, whether or not the purge has run.

#### Scenario: IMP-20 an expired batch is not readable before the purge
- **GIVEN** a stored batch whose `expires_at` is one minute in the past and a second whose `expires_at` is one minute ahead
- **WHEN** the member reads each
- **THEN** the first answers 404 `expired` and its rows still exist, and the second answers 200
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`

### Requirement: IMP-21 Expired batches are purged by the worker
`import_purge_expired()` SHALL be `security definer` with an empty search path, executable by `mycrm_app` and not by `public`, and SHALL raise 42501 when its owner cannot bypass RLS. `purgeExpiredBatches` SHALL delete every batch of every workspace whose `expires_at` has passed together with its rows, MUST keep unexpired batches, MUST be safe to run twice, and the worker SHALL run it on every tick; when the delete fails the data stays hidden and the job reports only its name and error.

#### Scenario: IMP-21 purge removes expired batches in all workspaces and keeps live ones
- **GIVEN** an expired batch in workspace A, an expired batch in workspace B and a live batch in A, each with rows
- **WHEN** `purgeExpiredBatches` runs twice, and once more on a pool whose delete fails
- **THEN** after the first run only the live batch and its rows remain, the second run deletes nothing and succeeds, and the failing run throws without deleting the live batch; `public` cannot execute `import_purge_expired()` and a call with a non-bypass owner raises 42501
- Test: `apps/api/src/capabilities/import/purge.db.test.ts`

### Requirement: IMP-22 Batches are isolated per workspace
A batch and its rows SHALL be readable and deletable only in their own workspace, a read of another workspace's batch id MUST answer 404 `not_found`, and with no workspace set a query MUST see nothing.

#### Scenario: IMP-22 another workspace and an unset workspace see nothing
- **GIVEN** a batch in workspace A with rows
- **WHEN** a member of workspace B calls `GET /import/batches/:id` with A's id, and `import_batches` and `import_rows` are read as `mycrm_app` in B and with no workspace set
- **THEN** the route answers 404 `not_found` and both reads return zero rows
- Test: `apps/api/src/capabilities/import/routes.test.ts`

### Requirement: IMP-23 A failure stores nothing and answers 503
Parse, match and insert SHALL run in one transaction, and a database failure at any step MUST roll back, leave no batch and no rows, and answer 503 `unavailable` without cell text in the body or the log.

#### Scenario: IMP-23 a failing row insert leaves no batch
- **GIVEN** a pool whose `import_rows` insert is made to fail
- **WHEN** a member posts a valid three-row CSV
- **THEN** the answer is 503 `unavailable`, `import_batches` and `import_rows` have no row for the workspace, and the body and the log contain no cell text
- Test: `apps/api/src/capabilities/import/dry-run.db.test.ts`
