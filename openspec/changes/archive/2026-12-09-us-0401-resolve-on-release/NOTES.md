# Notes

## Summary
- Migration `0030_capture_item_resolution.sql`: `resolve_state`, `resolve_error`, `resolve_claimed_at` on `capture_items` (+ partial index, column grant).
- `capture/store.ts`: `resolveItem` (guarded claim with 5 min lease, 3 attempts with backoff, `resolved` / `failed` / `retries_exhausted` outcomes), `resolvePendingItems` sweep (max 50), and `processHeldItem` calls `resolveItem` after release, swallowing errors so the release stands.
- `capture/release.ts`: new `runResolveTick` (distinct workspaces from sync targets, one sweep each); exported from the capture index.
- `apps/api/package.json` exports `./entity-resolution`; `apps/worker/src/main.ts` adapts `resolveReleasedItem` into the store's resolver, wires `isPermanent`, and adds a `capture-resolve` job.
- Verified: `resolve.db.test.ts` (CAP-50..59) passes against Postgres; `npm run check` and `npm run build` pass.

## Notes on main
- The release step already runs in the worker on main (`runReleaseTick`), so the proposal's "Known gap" no longer applies; the store used there now also resolves inline.
- The sweep tick lives in the capture capability (`runResolveTick`) rather than inline in `main.ts`, so it can use `listSyncTargets` through the connections index.

## Docs to update
- None required.
