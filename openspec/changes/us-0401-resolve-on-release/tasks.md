## 1. Database
- [ ] 1.1 Migration `NNNN_capture_item_resolution.sql` (next free number; owner capture)

## 2. Capture store
- [ ] 2.1 `ItemResolver` and store options; `resolveItem` with claim, retries and outcome writes
- [ ] 2.2 `processHeldItem` calls `resolveItem` after release without letting it fail the release
- [ ] 2.3 `resolvePendingItems` sweep

## 3. Worker
- [ ] 3.1 `apps/api/package.json` `exports`: add `./entity-resolution` beside `./capture` (#72); `npm run typecheck` and `npm run build` pass for api and worker
- [ ] 3.2 `apps/worker/src/main.ts`: adapt #76's resolver to `(workspaceId, itemId)` and wire `isPermanent` from its three permanent error classes; run the sweep once per distinct workspace id from the sync targets each tick

## 4. Tests
- [ ] 4.1 `apps/api/src/capabilities/capture/resolve.db.test.ts` for CAP-50..59
