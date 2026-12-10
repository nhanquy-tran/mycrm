## Decisions

- **Request.** `POST /import/dry-run` takes JSON `{ object: "contacts"|"companies"|"deals", csv: string, template?: "pipedrive"|"hubspot", overrides?: { "<column index>": "<target>" } }`. Without `template` and `overrides`, the template is the one the template detector finds, else every column is unknown. The body is limited to 11 MiB of JSON (413 `too_large`), so a 10 MiB CSV heavy in quotes or newlines can exceed it and get 413 before `parseCsv` sees it; that is the intended limit. `parseCsv` enforces 10 MiB and 20,000 rows on the text itself. The mapping (index to target, no header text) is stored on the batch.
- **One transaction.** `previewImport` runs parse, map, match and the inserts in one workspace transaction as the person; any failure leaves no batch and no rows. The write is admitted first with action class `internal_write` for the person; a refusal answers 403 `not_admitted`.
- **No record writes.** The only tables written are `import_batches` and `import_rows`. `matchExisting` is the single read of records and is read-only.
- **Matching** (`matchExisting`, lower-cased and trimmed, oldest row first):
  - contact by `email`; a row with no email is a `create`.
  - company by `domain`; a row with no domain is a `create`.
  - deal by `name` and company: the company is found by name (case-insensitive); the deal matches when its name is equal and its `company_id` equals that company's id. A `company_name` that finds no company is a `create`; a row with no company name matches only a deal with no company.
  - Lookups are batched per object (`= any($1)`), never one query per row.
- **In-file duplicates.** A second row with the same match key as an earlier row in the file becomes an `error` with code `duplicate_in_file`, so one file cannot create the same record twice later. Rows without a key are never duplicates.
- **Row actions.** `create`: no match. `update`: a match; `matched_record_id` is stored, with no diff against current values. `error`: a `RowError` from `mapRows` or `duplicate_in_file`; only the code is stored, never cell text. Counts are `rows`, `create`, `update`, `error` and always add up.
- **Preview.** Response `{ id, object, status, expires_at, counts, preview: { create, update, error } }`, each list the first 50 rows by `row_number`: `create` items `{ row, fields }`, `update` items `{ row, record_id, fields }`, `error` items `{ row, code }` (`row` is the 1-based data row). Sent with `cache-control: no-store`. Bounded by the 50 limit, so there is no cursor.
- **Expiry.** `expires_at = created_at + 24 hours`. `GET` of an expired batch is 404 `expired` even before the purge runs. `purgeExpiredBatches` deletes expired batches (rows cascade) through the security-definer function `import_purge_expired()`, called by a worker job every tick; deleting is idempotent.
- **HTTP.** No session 401; viewer 403 `forbidden`; non-uuid `:id` 404 `not_found` before any query; another workspace's batch 404 `not_found`; invalid JSON, `object`, `template`, `overrides` or `csv` not a string 400 `invalid_request`; mapping refused by `buildMapping` 400 `invalid_mapping`; reader codes `empty`, `too_many_rows`, `malformed_csv`, `invalid_encoding` 400 with that code, `too_large` 413; database failure 503 `unavailable`. A validation problem never surfaces as 503.
- **Empty values.** `mapRows` already drops empty cells; a row whose fields are all absent is `missing_required`, so no row stays undecided.
- **Privacy.** Cell values are stored only in `import_rows.data` for at most 24 hours (ADR-0014); never in logs, errors, the audit log or the egress log. No model call happens here, so the egress log is untouched. CSV text is data, never instructions.
- **Audit volume.** `import_rows` has the audit trigger (ADR-0010) because the CI coverage check requires it on every workspace table, so a 20,000-row file adds 20,000 audit events of ids only (and the purge as many); `audit_events` is append-only. The purge deletes in one statement and the trigger records it as `system`. Dropping the row trigger needs an ADR-0010 exception: left to the owner; rows are inserted with one `unnest` insert per 1,000 rows.
- **Order with #293.** This change calls the reader, mapping and row functions of #293, so it depends on it.

## Data model

- `import_batches` (owner `import`): `id`, `workspace_id` (tenant, `uuid not null references workspaces(id) on delete cascade`), `object` (contacts, companies, deals), `status` (`previewed`, `committed`, `undone`; only `previewed` is written here), `mapping` jsonb, `row_count`, `create_count`, `update_count`, `error_count`, `created_by` (`uuid not null references users(id) on delete cascade`, so deleting a user deletes their previews, matching ADR-0014), `created_at`, `expires_at` (`created_at + 24 hours`, check `expires_at > created_at`). `unique (id, workspace_id)`.
- `import_rows` (owner `import`): `id`, `workspace_id` (`uuid not null references workspaces(id) on delete cascade`), `batch_id`, `row_number`, `action` (`create`, `update`, `error`), `matched_record_id` (no foreign key: the record can be deleted before commit), `data` jsonb (mapped fields; null for errors), `error_code`. Foreign key `(batch_id, workspace_id)` to batches on delete cascade (rows go with their batch, their user and their workspace); `unique (batch_id, row_number)`; check that `update` has a `matched_record_id` and `error` has an `error_code`.
- RLS on both: enabled and forced; select, insert and delete policies for `mycrm_app` on `workspace_id = app.workspace_id`; grants select, insert, delete (no update: a preview is never edited; a later change adds update on `status`). `mycrm_app` is the role the API connects as. `created_by` and `workspace_id` are set by the server from the session, never from the body.
- Audit trigger on both; isolation-harness fixtures for both in `packages/db/src/isolation.db.test.ts`. Retention 24 hours then purged (ADR-0014). No existing rows. The migration takes the next free number when built.
- `import_purge_expired()` is `security definer` with `set search_path = ''` and the fully qualified `public.import_batches` and `public.import_rows` (rows cascade); it deletes only `expires_at <= now()` and returns the count. It starts with the owner check used by `list_outbound_mail_workspaces` (migration 0044): it raises 42501 unless `current_user` has `rolsuper` or `rolbypassrls`. `revoke execute ... from public`, then `grant execute` only to `mycrm_app`, the role the worker connects as. See NOTES.md, Docs to update.

## Access

- Read: members and admins of the workspace read any batch of the workspace; policy `workspace_id = app.workspace_id`.
- Write: members and admins insert through `previewImport`; delete only through expiry (the purge function) or workspace cascade; nobody updates.
- Filter: every query runs inside the workspace transaction (RLS filters); `GET` selects the batch by `id` under RLS and compares `expires_at` in code: absent is 404 `not_found`, past is 404 `expired`, and the rows queries never run for an expired batch.
- Volume: a batch holds at most 20,000 rows. The response reads at most 50 rows per action with three limited queries; counts come from the batch row, not from counting rows. Matching is batched, not per row.
- Access columns: `workspace_id`, `created_by`, `expires_at`, `status`; set by the server only, and the body cannot name them.

## Contracts

Response types are local to the `import` capability (not in `packages/shared`). `entity-resolution` exports `matchExisting` from its `index.ts`; its existing exports are unchanged. No device API or extension impact.

## Failure modes

- Database failure at any step: rollback, 503, nothing stored; no partial batch.
- Admission refuses: nothing stored, 403.
- The reader or the mapping refuses: nothing stored, 400 or 413.
- The purge failing leaves expired data in place but hidden (`GET` checks `expires_at`); the worker logs the job name and error only and tries again next tick.
- Fail closed: any unexpected error answers 503 and never a partial preview.

## Follow-ups

Any member of the workspace reads any batch of that workspace, cell values included, for 24 hours (the Access answer). No cap on live batches per workspace (out of scope): one member can hold many 20,000-row batches for 24 hours.

## Alternatives

- Compute the preview without storing it: rejected, because the story requires the batch `previewed` and a later commit must apply the same rows the person reviewed.
- Store the raw CSV in the batch: rejected, because it keeps far more personal data than the mapped rows.
- Purge on each dry run in the same workspace: rejected, because an idle workspace would keep personal data past 24 hours.
- Match inside `import` with its own queries on `contacts`: rejected, because the story says to use entity-resolution and rule 9 keeps other capabilities' tables behind their index.

## ADR impact

Follows ADR-0003, 0005 (admission), 0010 (audit), and rule 6 (file text is data). Proposes ADR-0014 (`docs/decisions/0014-import-preview-retention.md`): stored preview data, 24-hour retention, purge by a security-definer function. The ADR index row is added by the completion review.
