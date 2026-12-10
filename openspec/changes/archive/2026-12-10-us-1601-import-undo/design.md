## Decisions

- **Claim, one transaction.** After admission (`internal_write`, person) `undoBatch` opens one workspace transaction and runs `update import_batches set status = 'undone', undone_at = now() where id = $1 and status in ('committed','partial') and applied_at > now() - interval '7 days'`. A concurrent second call waits on the row and then sees `undone`: one 200, one 409. Zero rows: read the batch; absent 404 `not_found`; `undone` 409 `already_undone`; `committed`/`partial` older than 7 days 409 `undo_expired`; any other status (`previewed`, `applying`) 409 `not_applicable`. Any later failure rolls back the whole transaction, so the batch keeps its old status and can be undone again (503). The claim, the work and the audit event share the transaction.
- **Rows.** Only rows with `applied_at` (a `partial` batch has unapplied rows; they are ignored), read by `row_number` in pages of 500 inside the transaction. `error` rows and unapplied rows have no outcome.
- **Created record (`create` row).** `undoImportRows` locks the record (`select ... for update`), then checks after the lock: kept `edited` if `personEditedFields` (from #295, passed in from `evidence` by `undoBatch`; `import` never reads evidence tables) finds any person edit; kept `linked` if any of these exists for it: a note or task (by `contact_id`, `company_id` or `deal_id`), a deal (by `contact_id` or `company_id`), field evidence (`recordsWithEvidence`), a memory fact by `(subject_type, subject_id)` (`recordsWithFacts`), a stage check of the deal (`stage_checks`, read by `records`, its owner), a transcript with that `deal_id` (`dealsWithTranscripts`), or a custom value (`recordsWithCustomValues`; apply never writes custom values, so any is a person's work). The checks read per page of 500 rows (one query per table and page, not per record). Each table is read through the index of its owning capability, as read-only functions that `undoBatch` passes to `undoImportRows` (like `personEditedFields`), so `records` never imports `evidence`, `memory` or `meetings` and no capability reads another's tables. If any of these checks cannot read, the undo aborts (503) and deletes nothing. Otherwise delete it: `deleted`. Record already gone: `record_missing`. A concurrent new note takes a key-share lock on the record, so the lock and the check cannot miss it.
- **Created company.** A company in `created_company` of `written_fields` is deleted only after the rows of the batch are processed and only if no contact, deal, note or task still references it, `recordsWithEvidence`, `recordsWithFacts` and `recordsWithCustomValues` (subject type `company`) find nothing for it, and nobody edited it; else it stays (`linked` or `edited`) and is listed. Same fail-closed rule as for contacts.
- **Updated record (`update` row).** Lock, then for each field of `written_fields`: put the previous value back (null if it was empty) unless a person edited the field (`edited`) or the current value differs from the written one (`changed`: an AI value or another import wrote it). Outcome `restored` if every field went back, else `kept` with the kept field names (names only). No `field_values` or `person_edits` row is written; ADR-0004 unchanged. The field-to-column mapping is the one `applyImportRows` uses.
- **Stored outcome.** Each row gets `undo_outcome` in `deleted`, `restored`, `kept`, `record_missing`. After undo, `previous_values` and `written_fields` are set to null (personal values no longer needed; `result_record_id` stays). Rows and batch are purged at 30 days (ADR-0015).
- **Answer.** 200 `{ id, status: 'undone', counts: { deleted, restored, kept, missing }, undone: [{ rowNumber, recordId, outcome }], kept: [{ rowNumber, recordId, reason: 'edited'|'linked'|'changed', fields? }] }`. At most 20,000 entries; ids, numbers and field names only, never cell text.
- **HTTP.** No session 401; member or viewer 403 `forbidden`; refused admission 403 `not_admitted` (batch unchanged); non-uuid id 404 `not_found` before any query; another workspace's batch 404 `not_found`; database failure 503 `unavailable` with nothing changed. A validation problem never surfaces as 503. Body empty and ignored.
- **Audit.** One `audit_events` row via `recordImportUndo` (table `import_undo`, row id the batch id, operation `update`), in the transaction. ADR-0010 triggers still record ids of deleted or restored records.
- **Deleted derived data.** Deleting a record would silently remove its memory facts (trigger `memory_delete_for_subject`), its custom values (trigger `custom_values_delete_for_record`), its stage checks (cascade) and its transcript link (set to null), so only records with no edits, notes, tasks, deals, field evidence, memory facts, custom values, stage checks and transcript links are deleted; no history, evidence or work is erased; the record's `entity_identities` rows, its `review_items` and its `merge_suggestions` (all derived, rebuilt from the sources) cascade with it; open review items on a created record are not a reason to keep it.

## Data model

- `import_batches` (owner `import`): new nullable `undone_at timestamptz`; the update grant of #295 (`status`, `applied_at`, `expires_at`) gains `undone_at`.
- `import_rows` (owner `import`): new nullable `undo_outcome text` (check in `deleted`, `restored`, `kept`, `record_missing`); the row update grant gains `undo_outcome` (`previous_values` and `written_fields` stay updatable from #295). Existing rows keep nulls.
- RLS stays enabled and forced; the update policies of #295 apply; audit triggers exist (ADR-0010); the isolation fixtures gain the new columns. Retention unchanged (30 days after apply). The migration takes the next free number when built, adds columns only (no destructive SQL).

## Access

- Read: members and admins read batches of their workspace (policy from #294).
- Write: admins undo through `undoBatch` only; policy plus column grants allow nothing else.
- Filter: every query runs in the workspace transaction (RLS); the claim also filters by id, status and window.
- Volume: up to 20,000 rows, read in pages of 500; the answer lists at most that many entries.
- Access columns: `status`, `applied_at`, `undone_at`, `workspace_id`, `created_by`: set by the server only; the body is empty.

## Contracts

Response types stay local to `import`. `records` exports `undoImportRows`, `evidence` exports `recordsWithEvidence`, `memory` exports `recordsWithFacts`, `meetings` exports `dealsWithTranscripts`, `customisation` exports `recordsWithCustomValues`, `audit` exports `recordImportUndo`, each through its `index.ts`. No device API or extension impact.

## Failure modes

- A lock or statement timeout (`SET LOCAL lock_timeout = '5s'` and `SET LOCAL statement_timeout = '30s'` on the undo transaction) is a database failure: full rollback, 503, batch retryable.
- Any database failure: the whole transaction rolls back, 503, batch keeps `committed`/`partial`, records untouched (fails closed: nothing is deleted on a doubt).
- Admission refusal: 403, nothing changed.
- A check that cannot read evidence, memory facts, stage checks, transcripts, notes, tasks or deals aborts the undo rather than deleting.

## Alternatives

- Chunked undo with an `undoing` status: rejected; one atomic, retryable transaction of at most 20,000 rows is kept (`lock_timeout` bounds each lock wait and `statement_timeout` each statement, not the whole transaction; locks are held until commit, which the page-wise reads keep short; #295 chunked apply because a partial apply is acceptable, a partial undo is not).
- Deleting created records regardless of later use: rejected by the story (work done since must stay).

## ADR impact

Follows ADR-0004, 0005, 0010 and the proposed ADR-0015 (imported values, undo data). No new ADR. Docs to update: see NOTES.md.
