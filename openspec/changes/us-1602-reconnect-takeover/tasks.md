# Tasks

## 1. Tests first
- [ ] 1.1 `apps/api/src/capabilities/connections/hubspot-takeover.test.ts` (stub HubSpot, injected `clearSyncPause`): IMP-89, IMP-92, IMP-93.
- [ ] 1.2 `apps/api/src/capabilities/import/hubspot-takeover.db.test.ts` (real Postgres, as `mycrm_app`): IMP-90, IMP-91, IMP-94, IMP-95.

## 2. Database
- [ ] 2.1 `packages/db/migrations/NNNN_hubspot_reconnect_takeover.sql` (next free number at build time): column grant and `updated_at` trigger.

## 3. Code
- [ ] 3.1 `import`: `clearOwnerMissing`, exported in `index.ts`.
- [ ] 3.2 `connections`: the reconnect PUT in `hubspot.ts` (new in #298) sets `connected_by` and `connected_at` and calls `clearSyncPause` in one transaction; `types.ts` adds the dep.
- [ ] 3.3 `apps/api/src/app.ts`: pass `clearOwnerMissing` into the connections deps.
