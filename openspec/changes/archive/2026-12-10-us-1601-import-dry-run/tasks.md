## 1. Database
- [x] 1.1 Migration (next free number): `import_batches`, `import_rows`, RLS, grants, audit triggers, `import_purge_expired()` (`set search_path = ''`, qualified names, revoke from public, grant to `mycrm_app`, 42501 owner check) (IMP-13, IMP-21; tests `apps/api/src/capabilities/import/migration.test.ts`, `apps/api/src/capabilities/import/purge.db.test.ts`)
- [x] 1.2 Add fixtures for both tables in `packages/db/src/isolation.db.test.ts` (IMP-22)

## 2. Matching
- [x] 2.1 `apps/api/src/capabilities/entity-resolution/match.ts`: `matchExisting`; export it from `index.ts` (IMP-15; test `apps/api/src/capabilities/import/match.db.test.ts`)

## 3. Dry run
- [x] 3.1 `apps/api/src/capabilities/import/preview.ts`: `previewImport` with admission, in-file duplicates, one transaction (IMP-14, IMP-16, IMP-17, IMP-23)
- [x] 3.2 `apps/api/src/capabilities/import/purge.ts`: `purgeExpiredBatches`; register the job in `apps/worker/src/main.ts` (IMP-21)

## 4. Routes
- [x] 4.1 `apps/api/src/capabilities/import/routes.ts`: `importRoutes`, statuses, roles, expiry on read; export from `index.ts` and mount in `apps/api/src/app.ts` (IMP-18, IMP-19, IMP-20; tests `apps/api/src/capabilities/import/routes.test.ts`, `apps/api/src/capabilities/import/dry-run.db.test.ts`)
