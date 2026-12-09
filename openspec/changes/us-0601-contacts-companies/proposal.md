Story: US-0601
Feature: F-06
Implements #57
Depends on: #10
Touches: records, packages/db/migrations, apps/api/src/capabilities/records, apps/api/src/app.ts, packages/shared/src/index.ts

# Contacts and companies: tables and CRUD API

## Why

US-0601 gives a member the CRM basics: contacts and companies they can create, read, update and delete (deals, tasks and notes are later items). Nothing in the API can store or read a record yet, so later waves (capture, views, timeline) have nowhere to write. This change adds the two core tables and their REST routes.

## What changes

- Migration `NNNN_records.sql` (`NNNN` = the next free number on main): tables `companies` and `contacts`, both `-- owner: records`, with forced RLS on `workspace_id`, one policy per command for the app role `mycrm_app`, and the ADR-0010 audit trigger (#10).
- `apps/api/src/capabilities/records/`: `recordsRoutes` mounts `GET/POST /records/contacts` and `GET/POST /records/companies` plus `GET/PATCH/DELETE .../:id`, validated inline and run through `withWorkspace` as the app role.
- A company name is unique per workspace, enforced by a unique index; a contact's `company_id` must reference a company in the same workspace, enforced by a composite foreign key.
- Shared view types `ContactView` and `CompanyView` in `packages/shared`, re-exported from its index.

## Out of scope

- Deals, tasks and notes (the other US-0601 records).
- Views, filters and saved views (US-0602); the timeline (US-0603).
- Contact and email deduplication (F-04 entity resolution); soft delete; importing.
- A web UI for records.

## Impact

- New: `packages/db/migrations/NNNN_records.sql`, `apps/api/src/capabilities/records/`, `packages/shared/src/records.ts`.
- Changed: `apps/api/src/app.ts` (mount `recordsRoutes`), `packages/shared/src/index.ts` (one export line).
- No new dependency, no new environment variable.
