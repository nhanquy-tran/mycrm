## 1. Database
- [ ] Migration `NNNN_custom_fields.sql` (next free number on main): the two tables, constraints, cap trigger, RLS, grants, audit triggers, record-delete trigger.
- [ ] Add both tables to the isolation harness fixture in `packages/db/src/isolation.db.test.ts`.

## 2. API
- [ ] `apps/api/src/capabilities/customisation/`: `validateCustomValue`, definition routes, value routes, `index.ts` exporting `customisationRoutes`.
- [ ] Mount in `apps/api/src/app.ts`; add `FieldDefinition` and `CustomValue` to `packages/shared/src/index.ts`.
