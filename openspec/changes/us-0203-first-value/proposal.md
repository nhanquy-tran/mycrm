Depends on: #77, #58, #116
Touches: onboarding, records, packages/shared/src/index.ts, apps/api/src/app.ts, apps/api/src/main.ts, apps/web

Story: US-0203
Feature: F-02
Implements #78

# First-value view: active deals and key contacts within 15 minutes

## Why

US-0203: the owner sees active deals and key contacts soon after connecting, before giving up. #77 reads the last 90 days and shows progress; this change adds a read-only view over the deals and contacts that exist, and shows it under the progress on the connections page, with the time since the import started against the 15-minute target.

## What changes

- `listFirstValue(client)` in `records` (exported from its `index.ts`): up to 10 active deals and up to 10 key contacts, read in SQL.
- `GET /onboarding/first-value` (`firstValueRoutes`): combines that read with the caller's backfill job start time and status into `FirstValueView` (ready, elapsed seconds, within target, backfill status, deals, contacts).
- `FirstValuePanel`, rendered by `ConnectionsPage` below `BackfillPanel`; it polls that one route while not ready or the backfill is running and shows the two lists.
- Three view types for it in `packages/shared/src/index.ts`.

## Out of scope

- Creating deals or contacts from mail (entity resolution #73 and extraction), pipeline stages from the interview (US-0204), and any write path.
- Closed or won/lost deal states (none exist yet), scoring or AI ranking, a separate page or navigation.
- Measuring or storing time to first value beyond the live view; no new table, no migration.
