Depends on: #298, #299, #348
Touches: import, apps/api/src/capabilities/import/routes.ts, apps/api/src/capabilities/import/index.ts, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx
Story: US-1602
Feature: F-16
Implements #300

# HubSpot connection page with sync status

Requirement IDs IMP-79..88.

## Why

The HubSpot connection (#298) and the sync (#299) have no screen. An admin must paste a token, see that it works and what the sync is doing, and be able to stop it, without reading logs.

## What changes

- New admin page `/settings/hubspot` (`HubspotPage`): token form when not connected; when connected, hub id, verified scopes, connected time, last sync time, counts pulled per object type, skipped count, a paused state with its reason code and a "Reconnect HubSpot" token form, and "Disconnect" with a confirmation naming what stops.
- `createHubspotApi` in `hubspotApi.ts`: the one fetch client for `GET/PUT/DELETE /api/connections/hubspot` (#298) and `GET /api/import/hubspot-sync`; every failure is a result, never a throw.
- `readHubspotSyncStatus` and route `GET /import/hubspot-sync` (admin only): per object type the linked count, `skipped`, `last_synced_at`, `last_error` and `updated_at` from `hubspot_sync_state` and `hubspot_links`. #299 added no route for these; this is read-only and adds no table.
- Nav link "HubSpot" for admins in `WorkspaceHeader`; route in `Root`.

## Out of scope

A "sync now" button, editing scopes, OAuth install, history of syncs, retrying a paused sync other than by reconnecting, showing individual skipped records, any database change.
