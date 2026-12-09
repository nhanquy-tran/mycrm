# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [x] 1.1 `apps/api/src/capabilities/evidence/review.db.test.ts` (real Postgres, as `mycrm_app`): EVD-40, EVD-41, EVD-44 (concurrent insert), EVD-46, EVD-47, EVD-49.
- [x] 1.2 `apps/api/src/capabilities/evidence/record-value.test.ts`: EVD-42, EVD-43, EVD-44 (sequential duplicate), EVD-45, EVD-48.

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_review_items.sql` (next free number on main): table, constraints, unique key, indexes, RLS, grants, audit trigger, and `create or replace function evidence_delete_for_record()` adding the `review_items` delete (design, Data model; #96 and #65 must be on main first; keep every existing delete in the function).

## 3. Evidence capability

- [x] 3.1 `store.ts`: `recordValue` and `listReviewItems`, shared evidence validation, `ReviewItemView`, `DEFAULT_CONFIDENCE_THRESHOLD`.
- [x] 3.2 `index.ts`: export the new names; no `app.ts` or shared index edit.

## 4. Finish

- [ ] 4.1 Run `npm run check` and fix all failures.
