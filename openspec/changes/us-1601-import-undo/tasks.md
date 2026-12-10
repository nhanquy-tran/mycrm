## 1. Database
- [ ] 1.1 Migration (next free number): `undone_at`, `undo_outcome`, grants (IMP-37; test `apps/api/src/capabilities/import/undo-migration.test.ts`)

## 2. Records, evidence, audit
- [ ] 2.1 `apps/api/src/capabilities/evidence/`: `recordsWithEvidence`; `memory/index.ts`: `recordsWithFacts`; `meetings/index.ts`: `dealsWithTranscripts`; `customisation/index.ts`: `recordsWithCustomValues`, each exported from its `index.ts` (IMP-39; test `apps/api/src/capabilities/import/undo.db.test.ts`)
- [ ] 2.2 `apps/api/src/capabilities/records/import-undo.ts`: `undoImportRows` (lock, checks after lock), exported from `index.ts` (IMP-38, IMP-39, IMP-40, IMP-41)
- [ ] 2.3 `apps/api/src/capabilities/audit/index.ts`: `recordImportUndo` (IMP-46)

## 3. Undo
- [ ] 3.1 `apps/api/src/capabilities/import/undo.ts`: `undoBatch`, claim, window, outcomes, nulling (IMP-38, IMP-42, IMP-43)
- [ ] 3.2 `apps/api/src/capabilities/import/routes.ts`: the undo route, roles, statuses; export from `index.ts` (IMP-44, IMP-45; test `apps/api/src/capabilities/import/undo-routes.test.ts`)
