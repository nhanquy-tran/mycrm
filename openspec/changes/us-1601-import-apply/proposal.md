Depends on: #294
Touches: import, apps/api/src/capabilities/import/index.ts, apps/api/src/capabilities/import/routes.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/evidence/index.ts, apps/api/src/capabilities/audit/index.ts
Story: US-1601
Feature: F-16
Implements #295

# Apply an import batch: create and update records from the previewed rows

## Why

After the dry run (#294) the person has reviewed what would change. This step applies exactly those stored rows, safely: chunked, with a person's edits kept, and with enough kept per row for a later undo.

## What changes

- Migration: widen `import_batches.status` to `previewed`, `applying`, `committed`, `partial`, `undone`; add update grants; add to `import_rows` the columns `applied_at`, `result_record_id`, `previous_values`, `written_fields` and `apply_error`.
- `POST /import/batches/:id/apply` (member or admin): `applyBatch` claims the batch, writes its `create` and `update` rows in chunks of 500 (one transaction per chunk), and ends the batch `committed` or `partial`.
- `applyImportRows` in `records`: creates or updates the records of one chunk and returns, per row, the record id, the previous values and the fields written. It never writes AI evidence and never records a person edit.
- `personEditedFields` in `evidence`: read-only, which fields of a set of records a person has edited.
- `recordImportApply` in `audit`: one audit event per batch.
- An applied batch keeps its rows 30 days (undo window) instead of 24 hours.
- Proposed ADR-0015: imported values (source kind `import`, people win, undo data, retention). The issue names 0013, which is taken by transcripts.

## Out of scope

Undo itself, retrying or resuming a `partial` batch, the web UI, custom field values (`custom.*` columns are skipped), `contact_name` on deals, creating stages, merging duplicates, the HubSpot sync.
