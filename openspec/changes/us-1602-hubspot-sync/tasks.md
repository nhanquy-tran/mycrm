# Tasks

## 1. Tests first (stub `fetch`; never the network)
- [ ] 1.1 `apps/api/src/capabilities/import/hubspot-sync.test.ts`: IMP-68 to IMP-70, IMP-73, IMP-74, IMP-77.
- [ ] 1.2 `apps/api/src/capabilities/import/hubspot-sync.db.test.ts` (real Postgres, as `mycrm_app`): IMP-67, IMP-71, IMP-72, IMP-75, IMP-76 (incl. concurrent ticks), IMP-78 (incl. list function and `suggest` level), plus isolation fixtures for both tables.

## 2. Database
- [ ] 2.1 `packages/db/migrations/NNNN_hubspot_sync.sql` (next free number at build time) per design (including `caught_up`), including `list_hubspot_sync_workspaces()` (owner `connections`).

## 3. Code
- [ ] 3.1 `connections`: `listHubspotConnections` (via the list function), `setHubspotConnectionStatus`, exported in `index.ts`.
- [ ] 3.2 `records`: `upsertSyncedRecords`, exported in `index.ts`.
- [ ] 3.3 `import`: `fetchHubspotPage`, `syncHubspotWorkspace`, `runHubspotSyncTick`, exported in `index.ts`.
- [ ] 3.3b one fixed-code log line per held or failed page (no property text).
- [ ] 3.4 `apps/worker/src/main.ts`: add the `hubspot-sync` job.
