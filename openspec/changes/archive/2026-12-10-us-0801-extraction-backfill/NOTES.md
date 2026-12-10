## Docs to update (after merge, by a person or the docs job)

- `docs/build-log/2026-12-09-days-3-5.md`, open question near line 92: record that owner decision 10 Dec adds a backfill and supersedes the no-backfill part of lead decision 28.
- `docs/product/feature-map.yml`: add the US-0801 backfill row once built.

## Test concerns

`extract-backfill.db.test.ts`: `MEM-79 the first budget refusal stops the batch` and `MEM-80 an old skipped item expires...` fail when the whole file runs and pass alone (`-t "MEM-79 the first|MEM-80"`). `makeAi().calls` records calls for every workspace, and the tick sweeps every workspace with a mailbox connection (as the spec says). Earlier tests (`MEM-79 ... oldest 20 of 25` leaves 5 skipped items; others leave more) leave `extraction_skipped` rows in other workspaces, so later ticks also call the router for them: 3 calls instead of 2 (MEM-79), 29 instead of 20 (MEM-80). Fix in the test: count only calls whose `workspaceId` is the test's workspace, or settle leftovers. The code was not changed to work around this.

## Summary

- Migration `0059_capture_extraction_skipped.sql` widens the `resolve_state` check and adds the partial index (it contains `drop constraint`, so it waits for `migration-approved`).
- `capture/skipped.ts` (exported from the index): `expireOldSkipped`, `claimSkippedItems` (settles excluded senders as `resolved`/`excluded`, leases at most 20 oldest within 30 days), `settleSkippedItem`, `releaseSkippedClaims`. `resolveItem` settles `extraction_skipped` when the resolver returns a code; the mailbox purge expires the account's skipped items.
- `resolveReleasedItem` returns `extractionSkipped` for `cap_reached` / `budget_unavailable`; `runExtractBackfillTick` (entity-resolution) loops per workspace; `apps/worker/src/jobs.ts` and `main.ts` register `extract-backfill`; the live resolver in `main.ts` passes the code through.
- Verified against a real database: MEM-78, 81..87 pass in the full run; MEM-79 (second) and MEM-80 pass alone and fail in the full run only because of the test isolation issue above.

## Debugging

Two failures, same root cause, verdict **test**:

- `MEM-79 the first budget refusal stops the batch` (3 calls, expected 2) and `MEM-80 an old skipped item expires...` (29 calls, expected 20).
- Root cause: `runExtractBackfillTick` sweeps every workspace with a mailbox (as the spec says). Earlier tests in the same file leave `extraction_skipped` rows in their own workspaces, so later ticks also call the router for them, and `makeAi().calls` counted every workspace. Evidence: both pass alone; in MEM-79 the leftover workspace adds one success plus one refusal (3 calls).
- Code is correct and unchanged.
- Change (test only, `extract-backfill.db.test.ts`): `makeAi(decide, only?)` answers calls from other workspaces with a success without recording them. MEM-79 (first refusal, both ticks) and MEM-80 pass `ws`. No assertion was removed or loosened.
- `npm run check` passes (288 files, 1206 tests).
