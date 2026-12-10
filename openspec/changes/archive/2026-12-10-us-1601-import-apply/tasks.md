## 1. Database
- [x] 1.1 Migration (next free number): status check (read its name from `pg_constraint` after #294 is built, fail if none), `applied_at`, row apply columns, update policies and column grants (IMP-25, IMP-36; test `apps/api/src/capabilities/import/apply-migration.test.ts`)

## 2. Records, evidence, audit
- [x] 2.1 `apps/api/src/capabilities/evidence/`: `personEditedFields`, exported from `index.ts` (IMP-27; test `apps/api/src/capabilities/evidence/person-edited.db.test.ts`)
- [x] 2.2 `apps/api/src/capabilities/records/import-rows.ts`: `applyImportRows` (row lock, edited fields read after it), exported from `index.ts` (IMP-26, IMP-27, IMP-28, IMP-34; test `apps/api/src/capabilities/import/apply.db.test.ts`)
- [x] 2.3 `apps/api/src/capabilities/audit/index.ts`: `recordImportApply` (IMP-30)

## 3. Apply
- [x] 3.1 `apps/api/src/capabilities/import/apply.ts`: `applyBatch`, claim, chunks, `partial`, retention (IMP-26, IMP-29, IMP-30, IMP-31, IMP-36)
- [x] 3.2 `apps/api/src/capabilities/import/routes.ts`: the apply route, statuses and roles; export from `index.ts` (IMP-32, IMP-33, IMP-35; test `apps/api/src/capabilities/import/apply-routes.test.ts`)
