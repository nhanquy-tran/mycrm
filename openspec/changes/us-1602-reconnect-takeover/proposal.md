Depends on: #298, #299
Touches: import, apps/api/src/app.ts, apps/api/src/capabilities/connections/types.ts, apps/api/src/capabilities/connections/hubspot.ts, apps/api/src/capabilities/import/index.ts, packages/db/migrations

# Reconnecting HubSpot takes over the connection and clears an owner_missing pause

Story: US-1602 (F-16). Implements #348. Requirement IDs IMP-89..95.

## Why

Sync (#299) pauses a workspace with `last_error = 'owner_missing'` when the connecting admin was deleted or demoted. Today the reconnect PUT (#298) does not change `connected_by`, so the pause can never end. Lead decision after the architect review of PR #345: an admin reconnecting takes the connection over and clears the pause.

## What changes

- The reconnect `PUT /api/connections/hubspot` also sets `connected_by` to the reconnecting admin and `connected_at = now()`.
- In the same transaction it calls `clearOwnerMissing`, exported by `import`, which sets `last_error = null` on this workspace's `hubspot_sync_state` rows where `last_error = 'owner_missing'`. `connections` receives it as the required `ConnectionDeps.hubspot.clearSyncPause` (wired in `apps/api/src/app.ts`), so it never writes the table and the two capabilities do not import each other.
- If clearing fails, the whole reconnect rolls back.
- Every write of `last_error` on `hubspot_sync_state` sets `updated_at = now()` (a trigger, so no writer can forget).
- Migration `NNNN_hubspot_reconnect_takeover.sql`: widens the update grant on `hubspot_connections` to `connected_by, connected_at`; adds the trigger.

## Out of scope

The pause logic itself (#299), the web status page (#300), other `last_error` values (they clear on the next good page), manual relink.
