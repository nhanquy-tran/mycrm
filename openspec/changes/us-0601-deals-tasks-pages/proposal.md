Depends on: #58, #59
Touches: records, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/api.ts, apps/web/src/api.test.ts, apps/web/src/Root.test.tsx, apps/web/src/DealsPage.tsx, apps/web/src/DealsPage.test.tsx, apps/web/src/TasksPage.tsx, apps/web/src/TasksPage.test.tsx
Story: US-0601
Feature: F-06
Implements #60

# Deals and tasks pages: list, detail, create and edit

## Why

US-0601 gives a member the CRM basics. #58 built the deal, stage, task and note tables and their API, and #59 the contacts and companies pages and the records client. A member still cannot see or change a deal or a task from the web. This change adds those pages inside the shell.

## What changes

- `DealsPage` at `/deals` with four views by path: list, detail at `/:id`, create at `/new`, edit at `/:id/edit`. Rows show name, stage name, amount and company; the detail shows every field.
- `TasksPage` at `/tasks` with a list, create at `/new` and edit at `/:id/edit`. Rows show title, due time, the linked record's kind and a done toggle. A task has no detail view: the row holds everything.
- `createRecordsApi` (from #59) gains typed calls to `/records/pipeline-stages` (list), `/records/deals` and `/records/tasks` (list, get, create, update), returning `PipelineStageView`, `DealView` and `TaskView` from `@mycrm/shared`.
- "Deals" and "Tasks" header links for every signed-in role; create, edit and done controls are hidden for viewers (the API role check, REC-27 of #58, enforces).

## Out of scope

- A notes page (list, detail, create, edit). The two-page build limit forces a split: notes get their own follow-up issue. The notes API from #58 is unchanged.
- Delete in the UI; stage management; pipeline/kanban views, filters, saved views (US-0602); the timeline (US-0603).
- Any API, database or shared-type change.

## Impact

- New: `DealsPage.tsx`, `TasksPage.tsx` and their tests.
- Changed: `Root.tsx`, `WorkspaceHeader.tsx`, `api.ts`, `api.test.ts`, `Root.test.tsx`.
- No new dependency, environment variable or ADR.
