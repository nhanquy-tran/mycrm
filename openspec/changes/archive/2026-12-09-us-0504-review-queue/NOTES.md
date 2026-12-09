# Notes: us-0504-review-queue

## Summary

- `packages/db/migrations/0025_review_items.sql`: `review_items` table (RLS forced, select/insert only for `mycrm_app`, audit trigger, unique source key, indexes). It also replaces `evidence_delete_for_record()` with the `field_values` and `person_edits` deletes kept and a `review_items` delete added.
- `evidence/store.ts`: `recordValue` (>= threshold goes to the ledger, below goes to `review_items` with `on conflict do nothing`; threshold must be in [0.75, 1]) and `listReviewItems` (keyset pages; the cursor carries `created_at::text` so microseconds are not lost). `index.ts` already exported the new names.
- Verification: `record-value.test.ts` (EVD-42, 43, 44, 45, 48) and `review.db.test.ts` (EVD-40, 41, 44, 46, 47, 48, 49) pass against a real Postgres. `npm run check` and `npm run build` pass. `bash .factory/core/scripts/pack-gates.sh` was not run: the command needed approval and was blocked in this session.

## Docs to update

- None.
