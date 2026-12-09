## ADDED Requirements

### Requirement: IMP-25 Batches and rows carry the apply state and stay tenant-isolated
The database SHALL allow batch status `applying`, `committed` and `partial` besides `previewed` and `undone`, give `import_batches` an `applied_at` column and `import_rows` the columns `applied_at`, `result_record_id`, `previous_values`, `written_fields` and `apply_error`, and grant `mycrm_app` update only on the status, `applied_at` and `expires_at` of batches and only on those apply columns of rows, with an update policy on `workspace_id` and RLS still forced.

#### Scenario: IMP-25 migration adds the columns, the statuses and the narrow update grants
- **GIVEN** all migrations have run
- **WHEN** the test reads the columns, the status check, `has_column_privilege('mycrm_app', ...)` and `pg_policies`
- **THEN** the new columns and statuses exist, `mycrm_app` may update only the named columns, `workspace_id` and `created_by` are not updatable, the apply body cannot name `expires_at`, both tables have an update policy, and RLS is enabled and forced
- Test: `apps/api/src/capabilities/import/apply-migration.test.ts`

### Requirement: IMP-26 Applying a previewed batch creates and updates the previewed rows
`POST /import/batches/:id/apply` SHALL, for a `previewed` batch, create a record for each `create` row and update the matched record of each `update` row from the stored mapped values, skip `error` rows, write in chunks of 500 rows with one transaction per chunk, end the batch `committed` and answer 200 with `{ id, status, counts: { applied, skipped, failed } }`.

#### Scenario: IMP-26 a previewed contacts batch is applied
- **GIVEN** a previewed contacts batch with one `create` row, one `update` row for an existing contact with an empty phone, and one `error` row
- **WHEN** a member posts to apply
- **THEN** the answer is 200 with status `committed` and counts `{ applied: 2, skipped: 0, failed: 0 }`, the new contact exists, the existing contact has the new phone, the error row created nothing, and the rows are marked applied
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-27 An imported value never overwrites a person's edit
An update from an import SHALL lock the matched record and read the person-edited fields after the lock in the same transaction, then skip every field a person has edited on that record, skip a value equal to the current one, write each other field, and MUST NOT write `field_values` or `person_edits` rows; the winner of a field a person edited MUST stay that person's value.

#### Scenario: IMP-27 an edited title is kept and an unedited phone is imported
- **GIVEN** a contact whose title and `firstName` a person edited and whose phone nobody edited, and an `update` row with a different title, first name and phone
- **WHEN** the batch is applied
- **THEN** a person edit made between the preview and the apply is also kept, the title and first name are unchanged, the phone is the imported one, `written_fields` lists only the phone, the batch counts the row as applied, and no `field_values` or `person_edits` row was added
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-28 Each applied row keeps what undo needs
Each applied row SHALL store its `applied_at`, the `result_record_id` of the record created or updated, the previous value of every field written (null for a field that was empty, null for a created record) and the fields written with the batch id as source of kind `import`.

#### Scenario: IMP-28 created ids and previous values are stored per row
- **GIVEN** a batch with one `create` row and one `update` row that changes a phone from `111` to `222`
- **WHEN** it is applied
- **THEN** the create row's `result_record_id` is the new contact's id with null `previous_values`, the update row's `previous_values` holds the phone `111`, its `written_fields` holds `222`, and both name this batch
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-29 A failure mid-way leaves a partial batch with the applied rows listed
When a chunk fails, `applyBatch` SHALL roll back only that chunk, keep the chunks already written and marked applied, end the batch `partial` and answer 200 with `failed` counting the rows not applied; each row SHALL be written under a savepoint so a row error does not fail the rest of its chunk, the rows of a chunk that rolled back SHALL get `apply_error` `write_failed`, and a row that cannot apply SHALL get an `apply_error` code and never cell text.

#### Scenario: IMP-29 a failing second chunk leaves the first chunk applied
- **GIVEN** a batch of 1,000 `create` rows and a pool whose write fails for the second chunk
- **WHEN** a member applies it
- **THEN** the batch is `partial`, rows 1 to 500 are applied with their record ids, rows 501 to 1,000 have no `applied_at`, `apply_error` `write_failed` and no record was created for them, and the counts are `{ applied: 500, skipped: 0, failed: 500 }`
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-30 One audit event is written per batch
`applyBatch` SHALL write exactly one audit event with table `import_apply` and the batch id as row id, in the transaction that sets the final status, and no cell text SHALL appear in it.

#### Scenario: IMP-30 one import_apply event for a batch of three rows
- **GIVEN** a previewed batch of three `create` rows
- **WHEN** it is applied
- **THEN** `audit_events` has exactly one row with table `import_apply` and that batch id as `row_id`, operation `update`, with actor kind `person`, and it holds no cell value
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-31 A batch applies at most once
The claim SHALL update the status from `previewed` to `applying` in one guarded statement that also sets `applied_at` and `expires_at` to 30 days ahead, so the purge never deletes an `applying` batch; so that of two concurrent applies one wins and the other answers 409 `not_applicable`; an expired batch answers 404 `expired`; a batch in any other status answers 409 `not_applicable` and writes nothing.

#### Scenario: IMP-31 two concurrent applies create each record once
- **GIVEN** a previewed batch of ten `create` rows
- **WHEN** two applies run at the same time, then a third runs after both, and a separate batch set to `applying` is given to `purgeExpiredBatches`
- **THEN** one answers 200 and the other 409 `not_applicable`, so does the third, ten contacts exist, an expired batch answers 404 `expired`, and the purge leaves the `applying` batch with `expires_at` about 30 days ahead
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-32 Applying is for members and admins, and the write is admitted
The route SHALL answer 401 without a session and 403 `forbidden` to a viewer, SHALL allow a member or an admin, and SHALL call the admission function for the person with action class `internal_write` before claiming, answering 403 `not_admitted` and leaving the batch `previewed` when it does not run.

#### Scenario: IMP-32 no session, viewer, refused admission, member and admin
- **GIVEN** workspace A with a viewer, a member and an admin, and two previewed batches
- **WHEN** an apply is made with no session, as the viewer, as the member with `internal_write` set to `off`, then as the member and as the admin with it restored
- **THEN** the answers are 401, 403 `forbidden`, 403 `not_admitted` with the batch still `previewed`, 200 and 200
- Test: `apps/api/src/capabilities/import/apply-routes.test.ts`

### Requirement: IMP-33 Bad ids and store failures answer a specific status
The route SHALL answer 404 `not_found` for a non-uuid id before any query and for another workspace's batch, and 503 `unavailable` for a database failure before the claim, in which case the batch MUST stay `previewed`; a validation problem MUST NOT answer 503.

#### Scenario: IMP-33 non-uuid, foreign batch and failing store
- **GIVEN** a batch in workspace A, a member of workspace B and a member of A with a pool whose claim fails
- **WHEN** B applies A's batch id, A's member applies `not-a-uuid`, then A's member applies the batch on the failing pool
- **THEN** the answers are 404 `not_found`, 404 `not_found` with no query run, and 503 `unavailable`, and the batch is still `previewed`
- Test: `apps/api/src/capabilities/import/apply-routes.test.ts`

### Requirement: IMP-34 Company and stage names are resolved and rows that cannot apply are marked
`applyImportRows` SHALL find the company of `company_name` by lower-cased name or create it once, find the stage of `stage_name` by name or use the first stage, skip `custom.*` and `contact_name`, and mark an `update` row whose matched record no longer exists `record_missing` and a contact email now held by another contact `email_taken`, committing the other rows of the chunk and ending the batch `partial`.

#### Scenario: IMP-34 deals get their company and stage, a deleted match is marked
- **GIVEN** a deals batch with two `create` rows naming company `Acme` (not yet existing) and stage `Won` or an unknown stage, and an `update` row whose deal was deleted after the preview
- **WHEN** the batch is applied
- **THEN** one company `Acme` exists, the first deal has the `Won` stage, the second the first stage, the update row has `apply_error` `record_missing`, and the batch is `partial`
- **AND** in a contacts batch of three `create` rows where the second row's email was taken by another contact after the preview, the second row has `apply_error` `email_taken`, the other two are applied in the same chunk, and the batch is `partial`
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`

### Requirement: IMP-35 Applying is isolated per workspace
An apply, its written records and its row updates SHALL touch only the caller's workspace, and with no workspace set an update of `import_batches` or `import_rows` MUST change nothing.

#### Scenario: IMP-35 another workspace's rows cannot be updated
- **GIVEN** an applied batch in workspace A and a pool connected as `mycrm_app`
- **WHEN** an update of its rows and batch is run in workspace B and with no workspace set
- **THEN** both statements change zero rows, and workspace B has no new records
- Test: `apps/api/src/capabilities/import/apply-migration.test.ts`

### Requirement: IMP-36 An applied batch is kept 30 days and an unapplied one 24 hours
The claim SHALL set `expires_at` to 30 days after the apply, so `purgeExpiredBatches` keeps the batch until then, and a batch never applied MUST still expire after 24 hours.

#### Scenario: IMP-36 the purge keeps an applied batch and deletes a stale preview
- **GIVEN** a batch applied one day ago and a previewed batch whose `expires_at` is one minute in the past, each with rows
- **WHEN** `purgeExpiredBatches` runs
- **THEN** the applied batch and its rows remain with `expires_at` about 29 days ahead, and the stale preview and its rows are deleted
- Test: `apps/api/src/capabilities/import/apply.db.test.ts`
