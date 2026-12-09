# Notes

## Summary

- Evidence: `RECORD_FIELDS` (view names), `deals` in `RECORD_TABLES`, field validation in the store, `evidenceTx(client)` (store logic now shared between the pool and client forms).
- Records: `edits.ts` (`recordEdits`) records one person edit per field in the row's transaction. Used by contacts/companies POST and PATCH (`routes.ts`) and deals (`mountResource` with `recordsEdits: true`; stages, tasks and notes do not record edits). POST skips null fields.
- `ai-value.ts`: `applyAiValue` requires `admitted: true`, validates with `readFields`, locks the row `for update`, appends evidence, writes the column unless the winner is a person edit.
- Verified: EVD-70/71 (`field-allowlist.test.ts`), EVD-72 to EVD-79 (`field-locks.db.test.ts`, run against the real database). `npm run check` and `npm run build` pass.

## Docs to update

- None beyond the archive of this change.
