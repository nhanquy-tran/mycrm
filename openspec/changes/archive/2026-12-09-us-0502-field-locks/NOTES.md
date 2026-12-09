# Notes

## Summary

- `packages/db/migrations/0021_person_edits.sql`: append-only `person_edits` (forced RLS, select/insert only, audit trigger, `edited_by` set null on user delete). `evidence_delete_for_record()` replaced from 0020 with one added `person_edits` delete.
- `store.ts`: `recordPersonEdit` (person actor only, validated before any connection) and `getWinningValue` (newest person edit, else newest AI value, else null; rejects on read failure).
- Verified by `person-edits.db.test.ts` (EVD-20..29, real Postgres) and `field-locks.test.ts` (EVD-25). `npm run check` and `npm run build` pass.

## Test concerns

None.

## Docs to update

None.
