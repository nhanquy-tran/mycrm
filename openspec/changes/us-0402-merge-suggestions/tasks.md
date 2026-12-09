## 1. Database
- [ ] 1.1 Migration `NNNN_merge_suggestions.sql` (next free number): table, RLS, policies, grants, audit trigger, index, harness fixture

## 2. Records
- [ ] 2.1 `recordsReader`: candidate duplicate pairs (grouped in SQL, limit 500) and contacts by ids
- [ ] 2.2 `recordsWriter.mergeContacts`: move every linking row, delete the dropped contact

## 3. Entity resolution
- [ ] 3.1 `scoreContactPair` (pure) and `suggestMerges`
- [ ] 3.2 `mergeSuggestionRoutes`: list, scan, accept, reject; mount in `apps/api/src/app.ts`

## 4. Tests (name the ENT id, written before the code)
- [ ] 4.1 `merge-migration.test.ts`, `merge-scan.test.ts`, `merge-routes.test.ts`, `merge-isolation.test.ts` in `apps/api/src/capabilities/entity-resolution/`
