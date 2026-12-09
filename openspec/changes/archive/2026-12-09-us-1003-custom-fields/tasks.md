## 1. Database
- [x] Migration `NNNN_custom_fields.sql` (next free number on main): the two tables (`workspace_id` referencing `workspaces` on delete cascade), constraints, cap trigger, RLS, grants, audit triggers, record-delete trigger.
- [x] Add both tables to the isolation harness fixture in `packages/db/src/isolation.db.test.ts`.

## 2. Evidence
- [x] `apps/api/src/capabilities/evidence/store.ts`: accept `custom.<key>` in the person-edit write and the winner read; keep rejecting it in the AI evidence insert (EVD-71).

## 3. API
- [x] `apps/api/src/capabilities/customisation/`: `validateCustomValue`, definition routes, value routes (person edit in the same transaction), `moveCustomValues`, `index.ts` exporting `customisationRoutes` and `moveCustomValues`.
- [x] `apps/api/src/capabilities/records/entities.ts`: `mergeContacts` calls `moveCustomValues` before deleting the dropped contact.
- [x] Mount in `apps/api/src/app.ts`; add `FieldDefinition` and `CustomValue` to `packages/shared/src/index.ts`.
