# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/records/records.db.test.ts` (real Postgres, as the app role `mycrm_app`): REC-10 (forced RLS, grants, audit trigger on the four tables), REC-11 (concurrent stage-name inserts), REC-16 (isolation: other workspace, no workspace, cross-workspace link), REC-17 (deleting a deal cascades its task and note and audits each delete).
- [ ] 1.2 `apps/api/src/capabilities/records/routes.test.ts`: REC-12 (deal CRUD; a foreign link 400), REC-13 (task CRUD; zero or two links 400), REC-14 (note CRUD), REC-15 (stage CRUD; duplicate 409; delete keeps the deal), REC-18 (viewer read-only), REC-19 (400 and 503), REC-20 (pagination; bad cursor 400) — through `createApp` with the `workspaces` deps.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_deals.sql` (`NNNN` = the next free number on main): `pipeline_stages`, `deals`, `tasks` and `notes` with `-- owner: records`, checks, the composite same-workspace FKs, the stage-name unique index, the exactly-one-link checks, enable and force RLS, four policies each, grants, and the audit trigger (design, Data model).

## 3. Records capability (`apps/api/src/capabilities/records/`)

- [ ] 3.1 `routes.ts`: extend the #57 routes with the four resource routes, inline validation, the value keyset pagination, 23503 → 400 and 23505 → 409 mapping, actor on writes (design, Decisions).
- [ ] 3.2 `index.ts`: export any new symbols; no `app.ts` change (the #57 mount already serves the records routes).

## 4. Shared types

- [ ] 4.1 `packages/shared/src/records.ts`: add `PipelineStageView`, `DealView`, `TaskView` and `NoteView`; the `index.ts` export line from #57 already re-exports the file.

## 5. Finish

- [ ] 5.1 Run `npm run check` and fix all failures.
