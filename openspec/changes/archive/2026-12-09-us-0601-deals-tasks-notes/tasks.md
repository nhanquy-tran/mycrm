# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [x] 1.1 `apps/api/src/capabilities/records/records.db.test.ts` (real Postgres, as the app role `mycrm_app`): REC-20 (forced RLS, grants, audit trigger on the four tables, `contacts_id_workspace_key`), REC-21 (concurrent stage-name inserts), REC-25 (isolation: other workspace, no workspace, cross-workspace link), REC-26 (deleting a deal cascades its task and note; deleting a contact and a company cascades their tasks and notes, keeps the deal with null links, and audits each change).
- [x] 1.2 `apps/api/src/capabilities/records/routes.test.ts`: REC-21 (stage CRUD; duplicate 409; delete keeps the deal), REC-22 (deal CRUD; a foreign link 400), REC-23 (task CRUD; zero or two links 400; patch without links keeps them; patch with one link moves it), REC-24 (note CRUD; link move), REC-27 (viewer read-only), REC-28 (400 and 503), REC-29 (pagination; bad cursor 400) — through `createApp` with the `workspaces` deps.

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_deals.sql` (`NNNN` = the next free number on main): first `alter table contacts add constraint contacts_id_workspace_key unique (id, workspace_id)`, then `pipeline_stages`, `deals`, `tasks` and `notes` with `-- owner: records`, checks, the composite same-workspace FKs, the stage-name unique index, the exactly-one-link checks, enable and force RLS, four policies each, grants, and the audit trigger (design, Data model).

## 3. Records capability (`apps/api/src/capabilities/records/`)

- [x] 3.1 One file per resource under `records/` (`stages.ts`, `deals.ts`, `tasks.ts`, `notes.ts`), each with its routes, plus one shared helper file (`helpers.ts`: keyset cursor and `limit` parsing, field validation, the task/note link rule) used by all four; inline validation, the value keyset pagination (stages in pipeline order), 23503 → 400 and 23505 → 409 mapping, and the actor on writes (design, Decisions); `routes.ts` from #57 mounts them.
- [x] 3.2 `index.ts`: export any new symbols; no `app.ts` change (the #57 mount already serves the records routes).

## 4. Shared types

- [x] 4.1 `packages/shared/src/records.ts`: add `PipelineStageView`, `DealView`, `TaskView` and `NoteView`; the `index.ts` export line from #57 already re-exports the file.

## 5. Finish

- [ ] 5.1 Run `npm run check` and fix all failures.
