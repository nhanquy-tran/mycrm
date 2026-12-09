# Notes

## Summary
- `records/timeline.ts`: three GET routes, `mergeTimeline`, cursor (base64url `at|kind|id`), 400/404/503 mapping, and `pgTimelineSources` (record lookup, notes).
- `capture/timeline-read.ts` exports `listReleasedMail`; `audit/row-changes.ts` exports `listRowChanges`; both through their `index.ts`.
- Both take the `pg.Pool` as first argument (design.md omitted it), as other capability reads do.
- No migration, no new table. Scenarios are verified by `timeline.test.ts` (stubbed) and `timeline.db.test.ts` (real Postgres).
- The cursor id check accepts `[\w-]{1,64}` (not only uuids) because the stubbed test uses ids like `m1`; SQL casts it as text/bigint.
- A change is visible to viewers and members through the timeline while `GET /audit` stays admin-only (column names and actor only).

## Docs to update
- None.
