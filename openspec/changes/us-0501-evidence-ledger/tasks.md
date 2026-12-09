# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/evidence/evidence.db.test.ts` (real Postgres, as the app role `mycrm_app`): EVD-01 (table, forced RLS, grants, audit trigger), EVD-02 (missing evidence columns fail; bad confidence and source type fail, a complete row succeeds), EVD-05 (isolation: other workspace, no workspace), EVD-06 (append-only: update and delete refused).
- [ ] 1.2 `apps/api/src/capabilities/evidence/store.test.ts`: EVD-03 (write and read newest first with audit events), EVD-04 (missing evidence and a non-uuid record id rejected before any query; store failure rejects with no row).

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_field_values.sql` (`NNNN` = the next free number on main): `field_values` with `-- owner: evidence`, the evidence `not null` and `check` constraints, enable and force RLS, select and insert policies, grants, the value/time index and the ADR-0010 audit trigger (design, Data model).

## 3. Evidence capability (`apps/api/src/capabilities/evidence/`)

- [ ] 3.1 `store.ts`: `pgEvidenceStore(pool)` with `insertValue(workspaceId, input, actor?)` (validate evidence and `record_table` against `RECORD_TABLES` before any query, write inside `withWorkspace` imported from `../workspaces` with actor `system`, fail closed) and `listValues(workspaceId, target)` (newest first, `confidence` as a number), and the `EvidenceStore`, `EvidenceInput` and `EvidenceView` types (design, Decisions).
- [ ] 3.2 `index.ts` exporting `pgEvidenceStore`, `RECORD_TABLES` and the three types; no `app.ts` or shared index edit.

## 4. Finish

- [ ] 4.1 Run `npm run check` and fix all failures.
