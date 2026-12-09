# Notes

## Summary
- Migration `0040_facts_retired_by.sql`: `facts.retired_by` with value check, tied-to-`retired_at` check, update grant.
- `store.ts`: every retire/correct/assert-replace sets `retired_by`; `personRetiredSince` and the `skipped_retired` outcome in `assertInTx`. `retireFact` already takes the advisory lock (via `lockActiveFact`).
- `facts-write.ts` (called by `extractMailFacts`): pre-check before evidence so a skipped fact writes no `field_values` row; `extract.ts` returns and reports `skippedRetired`.
- Verified by `retire-durable.db.test.ts` (MEM-01, 70-74, 76, 77) and `extract-retired.db.test.ts` (MEM-75); `npm run check` and `npm run build` pass against Postgres.

## Docs to update
- None.
