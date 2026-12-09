## 1. Database
- [x] 1.1 Migration `NNNN_merge_suggestions.sql` (next free number): table, RLS, policies, grants, audit trigger, index, harness fixture

## 2. Records
- [x] 2.1 `recordsReader`: candidate duplicate pairs (joined in SQL, keyset pages of 500 on `(contact_a, contact_b)`) and contacts by ids
- [x] 2.2 `recordsWriter.mergeContacts` and `CONTACT_LINKS`: move deal, task and note links, delete the dropped contact

## 3. Entity resolution
- [x] 3.1 `scoreContactPair` (pure) and `suggestMerges` (loops pages until one has fewer than 500 pairs)
- [x] 3.2 `mergeSuggestionRoutes`: list, scan, accept (unlocked read of the dropped contact's addresses, email advisory locks in sorted order, then both contact rows `for update` in id order, re-read or 409 `merge_conflict`; add the dropped contact's `email` as an identity of the kept one; the accepted row goes with the dropped contact, so a repeat answers 404 `not_found`), reject (409 `already_decided` on a rejected row); list filter `pending` or `rejected`; mount in `apps/api/src/app.ts`

## 4. Tests (name the ENT id, written before the code)
- [x] 4.1 `merge-migration.test.ts`, `merge-scan.test.ts`, `merge-routes.test.ts`, `merge-isolation.test.ts` in `apps/api/src/capabilities/entity-resolution/`
