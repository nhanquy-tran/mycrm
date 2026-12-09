Depends on: none
Touches: workspaces, packages/db/migrations
Story: US-0101
Feature: F-01
Implements #2

## Why

Every later feature stores company data. Before any of it exists, the database must keep each workspace's rows away from every other workspace, even when application code has a bug (US-0101, US-0103, CLAUDE.md rule 2). Postgres is ours to secure (ADR-0001): no hosted auth or RLS comes for free.

## What Changes

- Migration `0002_workspaces.sql`: the `workspaces`, `users` and `workspace_members` tables, a non-owner role `mycrm_app`, forced row-level security with policies keyed on `app.workspace_id`, and grants for `mycrm_app` (read only in this change).
- A per-request database context in `apps/api/src/capabilities/workspaces/`: `withWorkspace` runs a callback in one transaction as `mycrm_app` with `app.workspace_id` set transaction-locally; `withAppRole` does the same with no workspace set (sees no tenant rows). Both are exported from the capability's `index.ts`.
- Database tests that prove isolation as the app role.

## Capabilities

### New Capabilities
- `workspaces`: tenancy, identity, sessions and the per-request workspace context.

## Out of scope

- Sign-in, identities and creating workspaces (#3); sessions and the session middleware (#4); web pages (#5).
- Inviting or removing members (US-0102); deleting a workspace; audit log (US-0105).
- A separate login role and password for the API (see design, Alternatives).

## Impact

- New: `packages/db/migrations/0002_workspaces.sql`, `apps/api/src/capabilities/workspaces/` (context module, `index.ts`, tests).
- CI already runs `npm run db:migrate` against a Postgres service before the tests; no workflow change.
