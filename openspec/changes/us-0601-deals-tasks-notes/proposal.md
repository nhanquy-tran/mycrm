Story: US-0601
Feature: F-06
Implements #58
Depends on: #57
Touches: records, packages/db/migrations, apps/api/src/capabilities/records, packages/shared/src/records.ts

# Deals with pipeline stages, tasks and notes: tables and CRUD API

## Why

US-0601 gives a member the CRM basics beyond contacts and companies: deals that move through pipeline stages, plus tasks and notes attached to any record. #57 delivers the `companies` and `contacts` tables and their routes; this change adds the four remaining tables and their CRUD routes, so a deal can be created against a stage, company or contact, and a task or note can hang off any record.

## What changes

- Migration `NNNN_deals.sql` (`NNNN` = the next free number on main): tables `pipeline_stages`, `deals`, `tasks` and `notes`, all `-- owner: records`, with forced RLS on `workspace_id`, one policy per command for the app role `mycrm_app`, and the ADR-0010 audit trigger. It first adds the unique key `contacts_id_workspace_key` on #57's `contacts (id, workspace_id)`, which the same-workspace contact links reference.
- The `recordsRoutes` from #57 gain `GET/POST /records/pipeline-stages`, `GET/POST /records/deals`, `GET/POST /records/tasks` and `GET/POST /records/notes`, each with `GET/PATCH/DELETE .../:id`, one file per resource under `records/`, validated inline and run through the workspace helper as the app role.
- A stage name is unique per workspace (unique index); a deal's stage, company and contact links, and a task or note's single record link, each reference a row in the same workspace through composite foreign keys.
- Shared view types `PipelineStageView`, `DealView`, `TaskView` and `NoteView` in `packages/shared/src/records.ts`.

## Out of scope

- Pipeline, kanban and table views, filters and saved views (US-0602); the timeline (US-0603).
- Deal proposals from email and stage moves proposed with evidence (US-0604, US-0605).
- A web UI for records.

## Impact

- New: `packages/db/migrations/NNNN_deals.sql`.
- Changed: `apps/api/src/capabilities/records/`, `packages/shared/src/records.ts`.
- No new dependency, no new environment variable.
