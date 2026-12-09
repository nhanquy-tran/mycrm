Tests: `apps/api/src/capabilities/entity-resolution/extract-backfill.db.test.ts`, `apps/api/src/capabilities/capture/resolve.db.test.ts`, `apps/worker/src/worker.test.ts`.

## 1. Database
- [ ] Migration `NNNN_capture_extraction_skipped.sql`: widen the `resolve_state` check, add the partial index.

## 2. Capture
- [ ] `ItemResolver` returns `extractionSkipped`; `resolveItem` settles `extraction_skipped` with the code.
- [ ] Add `expireOldSkipped`, `claimSkippedItems`, `settleSkippedItem` and `releaseSkippedClaims` to the store; reuse the exclusion SQL fragment #313 exports from `search.ts`.
- [ ] `purgeMailboxData`: set `expired` on the account's released `extraction_skipped` items in the same transaction.

## 3. Entity resolution
- [ ] `resolveReleasedItem` returns `Resolved & { extractionSkipped?: string }`, setting it for `cap_reached` and `budget_unavailable`.
- [ ] `runExtractBackfillTick`: expire, claim, loop; on a budget code call `releaseSkippedClaims` for the unprocessed items and stop; treat a gone row or item-not-released as done; export it.

## 4. Worker
- [ ] Register job `extract-backfill` in `apps/worker/src/main.ts`.
