# Notes

## Summary

- Migration `0029_capture_attendees.sql`: `attendees text[]` (default `{}`, max 200), GIN index, update grant.
- `syncCalendar` stores trimmed, lowercased, de-duplicated attendee and organizer addresses (max 200); malformed, missing or cancelled events store `{}` (REC-70, `attendees.test.ts`).
- `capture/meetings.ts` `listMeetings` (exported from the index): confirmed events matched by address or exact domain, keyset on `(starts_at, id)` (REC-71..74, `meetings.db.test.ts`, `timeline-meetings.db.test.ts`).
- `records/timeline.ts`: `meeting` kind added to the cursor kinds and the merge; company domain passed to the read; a failing read still answers 503 (REC-75, REC-76, `timeline-meetings.test.ts`).
- `CalendarEventInput.attendees` is optional (stored as `{}` when absent) because the existing `sync.db.test.ts` builds inputs without it.
- `npm run check` and `npm run build` pass against a real database. I could not run `module-check.mjs` or `pack-gates.sh` (not allowed in this shell); the new code imports other capabilities only through their index.
- PR body must say: a free-mail domain set by a person on a company matches every attendee of that domain.

## Docs to update

- `docs/platform-notes.md`: none needed.
