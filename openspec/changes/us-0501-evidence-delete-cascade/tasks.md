# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/evidence/evidence-delete.db.test.ts` (real Postgres): EVD-60 to EVD-67.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_evidence_delete_cascade.sql` (`NNNN` = next free number on main): `-- owner: evidence`; `evidence_delete_for_record()` as `security definer`, `search_path = ''`; revoke from public; `after delete` row triggers on `contacts` and `companies`.

## 3. Finish

- [ ] 3.1 Run `npm run check` and fix all failures.
