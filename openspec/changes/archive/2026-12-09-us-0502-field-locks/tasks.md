# Tasks

## 1. Tests first (titles start with the requirement ID)

- [x] 1.1 `apps/api/src/capabilities/evidence/person-edits.db.test.ts` (real Postgres, as `mycrm_app`): EVD-20 (table, forced RLS, grants, audit trigger), EVD-26 (isolation), EVD-27 (append-only), EVD-29 (record delete removes edits, asserted on both `contacts` and `companies`; also re-run #96's EVD-65 owner-bypass test against the replaced function), EVD-21 user-delete scenario (editor set null, edit kept; delete the user with no `mycrm_app` actor so the audit trigger takes the `system` branch).
- [x] 1.2 `apps/api/src/capabilities/evidence/field-locks.test.ts`: EVD-21 (edit stored and audited), EVD-22 (winner rules), EVD-23 (later edit replaces; AI still appended), EVD-24 (clearing locks empty), EVD-25 (input and failure rejects), EVD-28 (concurrent edits: two separate `mycrm_app` connections each insert in an open transaction, then both commit, so the race is deterministic and not timing-based; assert the winner from the stored `(created_at, id)` pair, not from the commit order).

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_person_edits.sql` (next free number on main): table, `-- owner: evidence`, RLS, grants, index, audit trigger (`after insert or update or delete`), `edited_by ... on delete set null`, `create or replace function evidence_delete_for_record()` copied from the newest migration on main that defines it (not from #96's spec), keeping every existing delete and the owner-bypass check, and adding only the `person_edits` delete; add the isolation-harness fixture.

## 3. Evidence capability

- [x] 3.1 Add `recordPersonEdit` and `getWinningValue` to the store, with `PersonEditInput` and `WinningValue` (`editedBy: string | null`), reusing the existing `RECORD_TABLES` export; AI winner ordered by `(created_at desc, id desc)`; export the types from `index.ts`.

## 4. Finish

- [x] 4.1 Run `npm run check` and fix all failures.
