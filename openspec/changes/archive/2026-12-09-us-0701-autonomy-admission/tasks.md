# Tasks

## 1. Tests first (titles start with the requirement ID)

- [x] 1.1 `apps/api/src/capabilities/decisions/admit.test.ts` (stub client): DEC-01, DEC-02, DEC-03 (admit part), DEC-04, DEC-05.
- [x] 1.2 `apps/api/src/capabilities/decisions/decisions.db.test.ts` (real Postgres, app role): DEC-03 (constraint), DEC-05 (tenant unset or different), DEC-07 (audit, concurrent upsert), DEC-08, DEC-09.
- [x] 1.3 `apps/api/src/capabilities/decisions/routes.test.ts` (through `createApp`): DEC-06, DEC-07 (status codes), DEC-08 (validation).

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_autonomy_settings.sql` (next free number): table with `-- owner: decisions`, checks, RLS, policies, grants, audit trigger `audit_row_change('action_class', 'workspace_id')`.
- [x] 2.2 Add the `autonomy_settings` fixture to `packages/db/src/isolation.db.test.ts`.

## 3. Shared types

- [x] 3.1 `packages/shared/src/index.ts`: `ActionClass`, `AutonomyLevel`, `Admission`, `AutonomySettingView`, the defaults table.

## 4. API

- [x] 4.1 `apps/api/src/capabilities/decisions/`: `admit` (one statement reading tenant, role and level; refuses `workspace_mismatch`), store (read and upsert), routes (in the workspace transaction with the person actor), `index.ts`.
- [x] 4.2 Wire the routes in `apps/api/src/app.ts` and `apps/api/src/main.ts`.
