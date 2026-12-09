Tests: `apps/api/src/capabilities/entity-resolution/extract-backfill.db.test.ts`, `apps/api/src/capabilities/capture/resolve.db.test.ts`, `apps/worker/src/worker.test.ts`.

## 1. Database
- [ ] Migration `NNNN_capture_extraction_skipped.sql`: widen the `resolve_state` check, add the partial index.

## 2. Capture
- [ ] `ItemResolver` returns `extractionSkipped`; `resolveItem` settles `extraction_skipped` with the code.
- [ ] Add `expireOldSkipped`, `claimSkippedItems`, `settleSkippedItem` to the store; share the exclusion SQL fragment with `search.ts`.

## 3. Entity resolution
- [ ] `resolveReleasedItem` returns `extractionSkipped` for `cap_reached` and `budget_unavailable`.
- [ ] `runExtractBackfillTick`; export it.

## 4. Worker
- [ ] Register job `extract-backfill` in `apps/worker/src/main.ts`.
