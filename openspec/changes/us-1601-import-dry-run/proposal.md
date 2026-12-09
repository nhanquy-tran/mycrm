Depends on: #293
Touches: import, apps/api/src/app.ts, apps/api/src/capabilities/entity-resolution/index.ts, apps/worker/src/main.ts, packages/db/src/isolation.db.test.ts
Story: US-1601
Feature: F-16
Implements #294

# Import dry run: upload, map and preview without writing records

## Why

US-1601 lets an owner bring a spreadsheet safely. After the reader and mapping (#293), the next step is the dry run: the person uploads a CSV with a mapping and sees what would be created, updated or rejected, before anything touches their records.

## What changes

- Migration with tables `import_batches` and `import_rows` (owner `import`), forced RLS, audit trigger.
- `POST /import/dry-run` (member or admin): reads the CSV with `parseCsv`, maps it with `buildMapping` and `mapRows`, looks up existing records with `matchExisting`, and stores the batch as `previewed` with one row per CSV row (`create`, `update` or `error`). `previewImport` does this in one transaction.
- `GET /import/batches/:id` answers the stored counts and the first 50 rows of each action.
- A batch expires 24 hours after it is created; `purgeExpiredBatches` deletes expired batches and rows, run by a worker job.
- `matchExisting` in `entity-resolution`: read-only lookup of the existing contact (by email), company (by domain) or deal (by name and company) for a mapped row. It never writes.
- `importRoutes` registers the two routes in `apps/api/src/app.ts`.
- Proposed ADR-0013 for the stored preview data and its retention.

## Out of scope

Writing records (commit), undo, the web UI, creating custom field definitions or checking custom values, matching companies by name when there is no domain, fuzzy or merge matching, a cap on live batches per workspace, listing batches, keeping the file name or the original file, and the read-only HubSpot sync (US-1602).
