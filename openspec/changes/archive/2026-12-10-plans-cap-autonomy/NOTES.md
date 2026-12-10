# Notes

Docs to update after merge: none. The feature-map row for US-1502 is added by the completion review.

## Summary
- `decisions/plan-cap.ts`: `maxLevelFor` and `lowerStoredLevels`.
- `admit` reads the plan in its single query and caps stored `do_silently` (PLN-16, PLN-17, PLN-18).
- `PUT /settings/autonomy`: 403 `plan_limit` / 503 for `do_silently` (PLN-13..15).
- `setPlan` takes a pool or client; `plan:set` runs it with `lowerStoredLevels` in one transaction (PLN-19..21).
