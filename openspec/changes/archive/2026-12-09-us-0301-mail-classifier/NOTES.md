# Notes: us-0301-mail-classifier

## Summary

- `tasks.ts`: new `classify-mail` task (small tier, read autonomy, output enum, mail text only inside `<data>`).
- `store.ts`: `processHeldItem` runs `classify-mail` after both checks allow, outside any transaction. `business` releases and sets `kind`; `personal`/`internal` set `kind` and stay held; any error stays held with `held_reason`. All writes and the read are guarded with `status = 'held' and kind is null`.
- `packages/db/migrations/0016_capture_item_kind.sql`: `kind` column, release check, partial index, `grant update (kind)`.
- Verified by `capture.db.test.ts` (CAP-04..09), `classifier.db.test.ts` (CAP-31..34), `tasks.test.ts` (CAP-30).

## Spec deviation

The design's release check `status <> 'released' or kind = 'business'` never fails when `kind` is null (the expression is NULL and Postgres accepts a NULL check). CAP-04 expects SQLSTATE 23514 for a release without a verdict. The migration uses `kind is not distinct from 'business'` instead.

## Status

My dev database applied the first version of 0016 (with `kind = 'business'`) before I fixed it, and I cannot alter or reset that database with the allowed commands. So CAP-04's last assertion (23514) still fails locally, and `npm run check` is not green (1 failed, 280 passed). A fresh database applies the corrected file; re-run `npm run db:migrate` on a fresh DB to confirm. Task 4.1 is left unticked.

## Test concerns

None. The test is right; the design SQL was wrong.

## Debugging

**Failure:** `capture.db.test.ts` CAP-04 "both checks allow releases the item", last assertion: `bad.code` was `undefined`, expected `23514`.

- **Root cause:** the shared test database had already applied the first version of `0016_capture_item_kind.sql` (check `kind = 'business'`, which accepts NULL). `migrate` records applied files by name and never re-runs them, so the corrected 0016 (`kind is not distinct from 'business'`) never reached that database. A fresh database would pass.
- **Evidence:** `npm run db:migrate` printed "database is up to date" and the test still failed; the 0016 file and the test were both correct.
- **Verdict:** code (migration state). The test is right.
- **Change:** added `packages/db/migrations/0017_capture_release_needs_business_fix.sql`, which drops the constraint if it exists and adds the corrected one. It is idempotent and safe on a fresh database. 0016 is unchanged. After `npm run db:migrate`, `npm run check` passes (64 files, 281 tests). Task 4.1 ticked.
