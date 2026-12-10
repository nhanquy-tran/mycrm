Depends on: #298, #295
Touches: import, packages/db/migrations, apps/api/src/capabilities/import/index.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/connections/index.ts, apps/worker/src/main.ts
Story: US-1602
Feature: F-16
Implements #299

# Read-only HubSpot sync: contacts, companies and deals pulled incrementally

Requirement IDs IMP-67..78.

## Why

With the token stored (#298), a worker tick can pull what changed in HubSpot so the owner can try mycrm beside it. mycrm only reads HubSpot.

## What changes

- `runHubspotSyncTick` (job `hubspot-sync` in `apps/worker/src/main.ts`): for each workspace with an `active` connection (`listHubspotConnections` in `connections`), `syncHubspotWorkspace` pulls contacts, companies and deals changed since the stored cursor, at most 5 pages of 100 per object type per tick.
- `fetchHubspotPage`: the one read call, through the injected `fetch`; honours `Retry-After` on 429.
- `upsertSyncedRecords` in `records`: writes one page of mapped properties, skipping fields a person edited (`personEditedFields` from #295, passed in by `import`), one savepoint per record; admission runs as the connecting admin.
- Migration `NNNN_hubspot_sync.sql`: `hubspot_sync_state` (cursor per object type) and `hubspot_links` (HubSpot id to record id: the origin of a synced record, and the deleted marks), both owner `import`; plus `list_hubspot_sync_workspaces()`, owner `connections`, so the tick can find active connections across workspaces.
- `setHubspotConnectionStatus` in `connections`: pause (`error`) on an invalid or revoked token.

A new HubSpot id that matches an existing mycrm contact by exact email, or company by exact name, is linked to it, and later syncs update that record's fields a person has not edited. #300 renders the sync state (`last_error`, `skipped`, `last_synced_at`) beside the connection.

## Out of scope

Writing to HubSpot; associations (contact to company, deal to contact or company), deal stages, custom properties; a manual "sync now" and the web status page; removing records when HubSpot deletes them; full re-sync after a cursor reset.
