## Decisions

- **Claim.** After admission (`internal_write`, person), `applyBatch` runs one guarded statement: `update import_batches set status = 'applying', applied_at = now(), expires_at = now() + interval '30 days' where id = $1 and status = 'previewed' and expires_at > now()`, so every batch that is not `previewed` is already inside the 30-day undo window and the purge of #294 never deletes an `applying` batch (also not one left `applying` after a failed final write). Zero rows: read the batch; absent 404 `not_found`, expired 404 `expired`, any other status 409 `not_applicable`. Two concurrent calls: one claims, the other gets 409.
- **Chunks.** Rows with action `create` or `update`, by `row_number`, 500 per transaction. `applyBatch` (in `import`) reads the chunk, passes `personEditedFields` of `evidence` as a function to `applyImportRows` of `records`; `import` never reads the evidence tables itself. Each chunk writes its records and marks its `import_rows` (`applied_at`, `result_record_id`, `previous_values`, `written_fields`) in the same transaction, so a row is either fully applied and listed or not applied. `applyImportRows` locks each matched record (`select ... for update`, the lock path of the AI-value write, EVD-74) inside the row savepoint and reads the edited fields after the lock in the same transaction, so a person's edit made meanwhile is never overwritten. Each row is written under a savepoint: a row error is recorded on that row and the rest of the chunk commits. `error` rows are never applied.
- **Source kind.** Every written value is listed in `written_fields` as `{ field: value }`; the row's batch id is the source and the kind is `import`. It is not AI evidence (no `field_values` row, no quote or model) and not a person edit (no `person_edits` row). ADR-0004 winner logic is unchanged: a person edit always beats it.
- **People win.** For an `update` row a field is skipped when `personEditedFields` says a person ever edited it on that record, or when the value is already equal. Skipped fields are not in `written_fields`. If every field is skipped the row still counts as applied, with an empty write. A `create` row has nothing edited.
- **Undo data.** `update` rows: `previous_values` holds the old value of each written field (null if it was empty). `create` rows: `result_record_id` is the new record, `previous_values` null. A company created only to satisfy `company_name` is listed in `written_fields` as `created_company` with its id.
- **Resolving names.** `company_name` finds a company by `lower(name)` or creates it (`on conflict (workspace_id, lower(name)) do nothing`, then re-select), so concurrent chunks cannot duplicate it. `stage_name` finds a stage by `lower(name)`, else the first stage by `position`, else none. `contact_name` and `custom.*` are skipped. Empty mapped fields are not written.
- **Rows that cannot apply.** An `update` row whose matched record was deleted since the preview gets `apply_error = 'record_missing'`; a contacts row whose email is now held by another contact (re-checked in the chunk transaction with `existingContactEmails` of `records`; `contacts.email` has no unique constraint and this change adds none) gets `email_taken` and is not written (the check and the insert share the chunk transaction; this is not race-free against a concurrent writer, which can still create a duplicate); the savepoint of a failing row is rolled back and the other rows of the chunk commit; the batch ends `partial`. Only codes are stored, never cell text.
- **Mid-way failure.** A chunk failure (database error) rolls back that chunk only and marks its rows `write_failed` (in a short follow-up write, codes only); earlier chunks stay and stay listed, and later chunks are still tried. All rows of one `personEditedFields` and `applyImportRows` call use the camelCase field names of `person_edits` (for example `firstName`). The batch ends `partial` and the answer is 200 `{ id, status, counts: { applied, skipped, failed } }`. If the final status write fails too the batch stays `applying` and is never reported `committed`; resuming it is out of scope. A database failure before the claim is 503 `unavailable`.
- **Counts.** `applied` rows applied, `skipped` update rows with nothing written (a subset of applied), `failed` rows not applied, derived as `rows - applied - error rows` and not from `apply_error` (the `write_failed` follow-up write can fail too). For a finished batch `applied + failed + error rows = rows`.
- **HTTP.** No session 401; viewer 403 `forbidden`; refused admission 403 `not_admitted` (batch stays `previewed`); non-uuid id 404 `not_found` before any query; another workspace's batch 404 `not_found`; expired 404 `expired`; wrong status 409 `not_applicable`; database failure before the claim 503 `unavailable`. A validation problem never surfaces as 503. The apply body is empty and ignored.
- **Audit.** One `audit_events` row per batch through `recordImportApply` (table `import_apply`, row id the batch id, operation `update` because the batch status changes), written in the transaction that sets the final status. ADR-0010 row triggers still record ids for each record written.
- **Retention.** The claim already sets `expires_at = now() + 30 days` (see Claim), so the purge of #294 keeps the batch from the moment it starts applying; the final status write only sets the status. ADR-0014 required a commit change to update retention: ADR-0015 does. A batch never applied still expires after 24 hours.
- **Privacy.** Cell values are read from the stored rows and written to records; never logged or put in errors or the audit log. No model call, so the egress log is untouched. CSV text is data.

## Data model

- `import_batches` (owner `import`): `status` check widened (drop and re-add the check; the builder looks its name up in the built #294 migration or `pg_constraint`, the #294 migration is not edited); new `applied_at timestamptz`. Update grant to `mycrm_app` limited to `status`, `applied_at`, `expires_at`.
- `import_rows` (owner `import`): new nullable `applied_at`, `result_record_id uuid` (no foreign key: undo handles missing records), `previous_values jsonb`, `written_fields jsonb`, `apply_error text` (check in `record_missing`, `email_taken`, `write_failed`). Update grant limited to those columns. Existing preview rows keep nulls.
- RLS stays enabled and forced; an update policy on `workspace_id = app.workspace_id` is added to both tables for `mycrm_app`, the role the API connects as. Audit triggers exist (ADR-0010); the isolation fixtures of #294 gain the new columns. Retention: 30 days after apply, 24 hours otherwise. The migration takes the next free number when built, after #294 is built; it reads the status check name from `pg_constraint` and fails if it finds none. It has no destructive statement beyond the check drop and re-add, so it needs no `migration-approved`.

## Access

- Read: members and admins read any batch of their workspace (policy from #294).
- Write: members and admins apply through `applyBatch` only; policy plus column grants allow nothing else.
- Filter: every query runs in the workspace transaction (RLS); the claim also filters by id and status.
- Volume: up to 20,000 rows, read in chunks of 500 by `row_number`; no unbounded read. Matches were stored at preview; no re-matching.
- Access columns: `status`, `expires_at`, `applied_at`, `created_by`, `workspace_id`: set by the server only; the body is empty.

## Contracts

Response types stay local to `import`. `records` exports `applyImportRows`, `evidence` exports `personEditedFields`, `audit` exports `recordImportApply`, each through its `index.ts`; existing exports unchanged. No device API or extension impact.

## Failure modes

- Database failure before the claim: 503, nothing changed.
- Failure inside a chunk: that chunk rolls back, batch `partial`, earlier chunks kept and listed.
- Admission refusal: batch stays `previewed`, 403.
- A failed final status write leaves `applying`, never `committed`.
- The purge cannot delete an applying or applied batch before its 30 days; it still deletes unapplied previews at 24 hours.
- A row error (`email_taken`, `record_missing`) never fails the other rows of its chunk.

## Alternatives

- One transaction for the whole batch: rejected, 20,000 rows hold locks long and the story wants `partial` with applied rows listed.
- Write imported values as evidence rows: rejected, evidence requires a quote and a model (ADR-0004); import is neither.
- A separate undo-log table: rejected, columns on `import_rows` already tie each change to its batch and row.

## ADR impact

Follows ADR-0004 (people win), 0005 (admission), 0010 (audit), and amends 0014 (retention of applied batches). Proposes `docs/decisions/0015-imported-values.md`, which also states that `previous_values` and `written_fields` keep personal values for 30 days, so a contact the person erases stays in `import_rows` until the purge; the owner confirms this trade-off, as for ADR-0012, before the ADR moves from proposed to accepted. The ADR index row is added by the completion review.
