# Tasks

## 1. Tests first (stub `fetch` for HubSpot; never the network)
- [x] 1.1 `apps/api/src/capabilities/connections/hubspot.test.ts`: IMP-57, IMP-59 to IMP-62, IMP-66.
- [x] 1.2 `apps/api/src/capabilities/connections/hubspot.db.test.ts` (real Postgres, as `mycrm_app`): IMP-58, IMP-63, IMP-64, IMP-65, plus the isolation-harness fixture for `hubspot_connections`.

## 2. Database
- [x] 2.1 `packages/db/migrations/NNNN_hubspot_connections.sql` (next free number at build time) per design: `-- owner: connections`, RLS, grants, audit trigger.

## 3. Connections (`apps/api/src/capabilities/connections/`)
- [x] 3.1 `hubspot.ts`: `HubspotClient`, `verifyHubspotToken`, `hubspotRoutes`, `readHubspotToken`, and its store.
- [x] 3.2 `routes.ts` mounts `hubspotRoutes`; `types.ts` adds optional `hubspot?: { fetch: typeof fetch }` to `ConnectionDeps`; `index.ts` exports `readHubspotToken`.
