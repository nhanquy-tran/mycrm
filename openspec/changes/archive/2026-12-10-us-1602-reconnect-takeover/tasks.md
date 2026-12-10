# Tasks

## 1. Tests first
- [x] 1.1 `apps/api/src/capabilities/connections/hubspot-takeover.test.ts` (stub HubSpot, injected `clearSyncPause`): IMP-89, IMP-92, IMP-93 (including the lock timeout).
- [x] 1.2 `apps/api/src/capabilities/import/hubspot-takeover.db.test.ts` (real Postgres, as `mycrm_app`): IMP-90, IMP-91, IMP-94, IMP-95. Update the IMP-65 isolation test in #298's `import` tests to the new wording (the app role cannot update `workspace_id`; `connected_by` is covered by IMP-90). Lead-approved wording change, not a weakened test.

## 2. Database
- [x] 2.1 `packages/db/migrations/NNNN_hubspot_reconnect_takeover.sql` (next free number at build time): column grant and `updated_at` trigger.

## 3. Code
- [x] 3.1 `import`: `clearOwnerMissing`, exported in `index.ts`.
- [x] 3.2 `connections`: the reconnect PUT in `hubspot.ts` (new in #298) sets `connected_by` and `connected_at` and calls `clearSyncPause` in one transaction; `types.ts` adds the dep.
- [x] 3.3 `apps/api/src/app.ts`: pass `clearOwnerMissing` into the connections deps.
