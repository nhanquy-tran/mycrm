# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [x] 1.1 `apps/api/src/capabilities/records/records.db.test.ts` (real Postgres, as the app role `mycrm_app`): REC-01 (forced RLS, grants, audit trigger), REC-02 (concurrent company-name inserts), REC-05 (delete company keeps the contact and audits its update), REC-06 (isolation: other workspace, no workspace, cross-workspace company link).
- [x] 1.2 `apps/api/src/capabilities/records/routes.test.ts`: REC-03 (create/read/update/delete a contact; missing or non-uuid id 404; another workspace's `companyId` 400), REC-04 (company CRUD; duplicate name and rename 409), REC-07 (viewer read-only), REC-08 (400 and 503), REC-09 (pagination; `companyId` filter; deleted cursor row; bad cursor 400) — through `createApp` with the `workspaces` deps.

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_records.sql` (`NNNN` = the next free number on main): `companies` and `contacts` with `-- owner: records`, checks, unique company name, composite same-workspace FK, enable and force RLS, four policies each, grants, and the #10 audit trigger (design, Data model).

## 3. Records capability (`apps/api/src/capabilities/records/`)

- [x] 3.1 `routes.ts`: `recordsRoutes(pool)` with inline validation and SQL in `withWorkspace`, value keyset pagination, 23503 → 400 and 23505 → 409 mapping, actor on writes (design, Decisions).
- [x] 3.2 `index.ts` exporting `recordsRoutes`; mount inside the existing `if (deps.workspaces)` block in `apps/api/src/app.ts`.

## 4. Shared types

- [x] 4.1 `packages/shared/src/records.ts` with `ContactView` and `CompanyView`; one `export * from "./records.js";` line in `packages/shared/src/index.ts`.

## 5. Finish

- [x] 5.1 Run `npm run check` and fix all failures.
