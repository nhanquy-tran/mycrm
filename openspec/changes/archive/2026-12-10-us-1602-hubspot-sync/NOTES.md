## Docs to update (after merge; builds cannot edit `docs/`)

- `docs/platform-notes.md`: add "`list_hubspot_sync_workspaces()` works only while its owner bypasses RLS, like `list_held_workspaces()` (hosting gate #30)."
- `docs/platform-notes.md`: add "HubSpot search returns at most 10,000 results per query and 100 per page; the sync pages by a `(modified date, hs_object_id)` cursor, never by offset."

## Summary

- Migration `0054_hubspot_sync.sql`: `hubspot_sync_state`, `hubspot_links` (RLS forced, narrow update grants, audit triggers) and `list_hubspot_sync_workspaces()` (owner `connections`).
- `connections`: `listHubspotConnections`, `setHubspotConnectionStatus`. `records`: `findSyncMatches`, `upsertSyncedRecords` (`sync-rows.ts`). `import`: `fetchHubspotPage` (`hubspot-fetch.ts`), `syncHubspotWorkspace`, `runHubspotSyncTick` (`hubspot-sync.ts`). Worker job `hubspot-sync`.
- `apps/api/vitest.config.ts`: `hubspot-kit.test.ts` excluded as a helper, like the other kits.
- Verified by `hubspot-sync.test.ts` and `hubspot-sync.db.test.ts` (IMP-67..78, against real Postgres) and the isolation fixtures. `npm run check` and `npm run build` pass.
- Not run: `module-check.mjs` and `pack-gates.sh` (the shell asked for approval).
- A lookback page replays items, so an item that is permanently invalid is counted in `skipped` again each time.
- Known limit: an item archived in HubSpot and later listed again by the archived listing is re-marked on each pass of that listing; the `archived_at` guard keeps it a no-op, but the listing is not narrowed.
- Known limit: `skipped` is a running counter, not a count of distinct bad records.

## Test concerns

- `hubspot-kit.test.ts` creates its own random `KEY` per test file, but `hubspot-sync.test.ts` and `hubspot-sync.db.test.ts` both tick every active connection in the shared database. When the two files run in parallel, a tick from one file cannot decrypt the other file's tokens, and `readHubspotToken` (#298) marks those connections `error`. Later ticks of the other file then find nothing (seen: IMP-68, 71, 72, 76 failing). Run one file at a time (`--no-file-parallelism`), all pass; the full `npm run check` also passed on its last run, so this is a flake, not a constant failure. The sweep lock serialises ticks but not the state between them. The kit should use one fixed key shared by both files, or the files should not run in parallel. `connections/hubspot.db.test.ts` may be hit the same way.

## Debugging

Failures: IMP-68 (`hubspot-sync.test.ts`), IMP-71, IMP-72, IMP-76 (`hubspot-sync.db.test.ts`); later also IMP-77 and a `skipped` of 2 in IMP-72. They passed alone and failed when both files ran in parallel.

**Root cause (one; verdict: test).** Both files share one Postgres database and `runHubspotSyncTick` reads every active connection in it. Two harness faults followed:
1. `hubspot-kit.test.ts` made `KEY = randomBytes(32)` per file. A tick from file A could not decrypt file B's token, and `readHubspotToken` set that connection to `error`, so file B's later ticks found nothing. Evidence: temporary logging showed `hubspot token cannot be decrypted` thrown from `readHubspotToken` inside the other file's tick.
2. With the key fixed, file A's tick still synced file B's live workspace against A's stubs. An unknown token sees an empty HubSpot, so an empty page set `caught_up = true` and B's next tick used the lookback and replayed the invalid contact (`skipped` 2 instead of 1). The advisory sweep lock serialised ticks but not the state between them.

**Code is correct.** An empty page marking the type caught up and the lookback replay are by design (see Summary).

**Exact changes (test helper and setup only; no assertion touched):**
- `hubspot-kit.test.ts`: `KEY` is the fixed `Buffer.alloc(32, 7)`; new `holdSweepLockPerTest(kit)` holds the `mycrm-global-sweep` advisory lock from `beforeEach` to `afterEach`, as the memory-review and stage-propose db tests do.
- `hubspot-sync.test.ts` and `hubspot-sync.db.test.ts`: call `holdSweepLockPerTest(kit)`; `sweep` now just runs the function (the lock is already held; a nested lock on another connection would deadlock).

Temporary `console.log` lines were removed. `npm run check` passes (255 files, 1088 tests). Not run: `pack-gates.sh` (the shell asked for approval).
