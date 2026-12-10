## ADDED Requirements

### Requirement: IMP-37 Batches and rows carry the undo state and stay tenant-isolated
The database SHALL give `import_batches` an `undone_at` column and `import_rows` an `undo_outcome` column limited to `deleted`, `restored`, `kept` and `record_missing`, and grant `mycrm_app` update on them in addition to the apply grants, with RLS still forced; an update with another workspace or no workspace set MUST change nothing.

#### Scenario: IMP-37 migration adds the undo columns with narrow grants
- **GIVEN** all migrations have run
- **WHEN** the test reads the columns, the check, `has_column_privilege('mycrm_app', ...)` and runs an update of an undone batch in workspace B and with no workspace
- **THEN** the columns and check exist, `workspace_id` and `created_by` are not updatable, both updates change zero rows, and RLS is enabled and forced
- Test: `apps/api/src/capabilities/import/undo-migration.test.ts`

### Requirement: IMP-38 Undo removes untouched created records and restores changed values
`POST /import/batches/:id/undo` SHALL, for a `committed` or `partial` batch within 7 days of its apply, delete each record the batch created that nobody edited or linked, put back the previous value of each field the batch changed, end the batch `undone`, set each row's `undo_outcome`, clear `previous_values` and `written_fields`, and answer 200 with the counts and the lists of what was undone and what was kept.

#### Scenario: IMP-38 an applied batch is undone
- **GIVEN** an applied contacts batch with one created contact and one update row that changed a phone from `111` to `222`
- **WHEN** an admin posts to undo
- **THEN** the answer is 200 with status `undone`, counts `{ deleted: 1, restored: 1, kept: 0, missing: 0 }`, the created contact is gone, the phone is `111`, the rows have outcomes `deleted` and `restored`, their `previous_values` and `written_fields` are null, and no `field_values` or `person_edits` row was added
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-39 Created records that were edited or linked stay and are listed
A record created by the batch SHALL be kept, with reason `edited` or `linked`, when after locking it a person has edited any field, or a note, task or deal references it, or field evidence, a memory fact, a custom value, a stage check or a linked transcript exists for it; a record already deleted SHALL be reported `record_missing`.

#### Scenario: IMP-39 edited and linked contacts stay
- **GIVEN** an applied batch of created contacts: one edited by a person, one with a note, one with a deal, one with a memory fact, one with a custom value, one with a stage check on its deal, one with a linked transcript, one untouched, and one already deleted
- **WHEN** an admin undoes the batch
- **THEN** only the untouched contact is deleted, the edited, noted, dealt, memory-fact, stage-check and transcript-linked ones stay and are listed with reasons `edited` and `linked`, the deleted one is `record_missing`, the memory fact, custom value, stage check and transcript still exist, and the counts are `{ deleted: 1, restored: 0, kept: 7, missing: 1 }`
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-40 Changed values come back unless changed since
For an `update` row, each field of `written_fields` SHALL be restored to its previous value (null if it was empty) unless a person edited it or its current value differs from the value the batch wrote; the row SHALL be `restored` when every field went back and otherwise `kept` with the kept field names; a person's edit MUST always win.

#### Scenario: IMP-40 a field changed since the apply is kept
- **GIVEN** an applied update row that wrote phone `222` and title `CEO` over `111` and empty, and afterwards a person edited the title
- **WHEN** an admin undoes the batch
- **THEN** the phone is `111`, the title is still the person's value, the row is `kept` with reason `edited` and fields `["title"]`, and no cell text is in the answer
- **AND** when the phone had been changed to `333` by another write, the phone stays `333` with reason `changed`
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-41 A company created by the batch is removed only when unused
A company listed in `created_company` SHALL be deleted only after the batch's records are processed and only if no contact, deal, note or task references it, no field evidence, memory fact or custom value exists for it, and nobody edited it; otherwise it SHALL stay and be listed.

#### Scenario: IMP-41 an unused company goes, a shared one stays
- **GIVEN** an applied deals batch that created companies `Acme`, `Beta`, `Gamma` and `Delta`, where after the apply a person's contact was linked to `Beta` and a memory fact was stored for `Gamma` and a custom value for `Delta`
- **WHEN** an admin undoes the batch
- **THEN** `Acme` is deleted, `Beta`, `Gamma` and `Delta` stay with the memory fact and custom value intact and are listed with reason `linked`
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-42 A batch is undone at most once
The claim SHALL update the status to `undone` in one guarded statement in the transaction of the work, so that of two concurrent undos one answers 200 and the other 409 `already_undone`, and a later undo answers 409 `already_undone` and changes nothing.

#### Scenario: IMP-42 two concurrent undos and a third
- **GIVEN** an applied batch of ten created contacts
- **WHEN** two undos run at the same time and a third runs after both
- **THEN** one answers 200, the other and the third answer 409 `already_undone`, the ten contacts are deleted once and the audit log has one `import_undo` event
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-43 Undo is limited to the window and to applied batches
The claim SHALL require status `committed` or `partial` and an `applied_at` less than 7 days ago; an older batch answers 409 `undo_expired`, a `previewed` or `applying` batch 409 `not_applicable`, and nothing is written; a `partial` batch SHALL undo only its applied rows.

#### Scenario: IMP-43 old, previewed and partial batches
- **GIVEN** a batch applied 8 days ago, a previewed batch, and a `partial` batch with one applied and one `write_failed` row
- **WHEN** an admin undoes each
- **THEN** the answers are 409 `undo_expired`, 409 `not_applicable` and 200 (counts for the one applied row), and the first two batches and their records are unchanged
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`

### Requirement: IMP-44 Undoing is for admins and the write is admitted
The route SHALL answer 401 without a session and 403 `forbidden` to a member or a viewer, SHALL allow an admin, and SHALL call the admission function for the person with action class `internal_write` before claiming, answering 403 `not_admitted` and leaving the batch unchanged when it does not run.

#### Scenario: IMP-44 no session, viewer, member, refused admission, admin
- **GIVEN** workspace A with a viewer, a member and an admin, and an applied batch
- **WHEN** an undo is made with no session, as the viewer, as the member, as the admin while admission cannot read the autonomy settings (admission refuses, fail closed), then as the admin with admission working
- **THEN** the answers are 401, 403 `forbidden`, 403 `forbidden`, 403 `not_admitted` with the batch still `committed`, and 200
- Test: `apps/api/src/capabilities/import/undo-routes.test.ts`

### Requirement: IMP-45 Bad ids and store failures answer a specific status and change nothing
The route SHALL answer 404 `not_found` for a non-uuid id before any query and for another workspace's batch, and 503 `unavailable` for a database failure, in which case the whole undo MUST roll back and the batch MUST keep its status; a validation problem MUST NOT answer 503.

#### Scenario: IMP-45 non-uuid, foreign batch and a failing write
- **GIVEN** an applied batch in workspace A with three created contacts, an admin of workspace B, and an admin of A with a pool whose write fails after the first record is deleted
- **WHEN** B undoes A's batch id, A's admin undoes `not-a-uuid`, then A's admin undoes the batch on the failing pool
- **THEN** the answers are 404 `not_found`, 404 `not_found` with no query run, and 503 `unavailable`, the batch is still `committed` and all three contacts still exist
- Test: `apps/api/src/capabilities/import/undo-routes.test.ts`

### Requirement: IMP-46 One audit event is written per undo
`undoBatch` SHALL write exactly one audit event with table `import_undo` and the batch id as row id in the transaction of the undo, and no cell text SHALL appear in it.

#### Scenario: IMP-46 one import_undo event
- **GIVEN** an applied batch of three created contacts
- **WHEN** an admin undoes it
- **THEN** `audit_events` has exactly one row with table `import_undo` and that batch id as `row_id`, operation `update`, actor kind `person`, holding no cell value
- Test: `apps/api/src/capabilities/import/undo.db.test.ts`
