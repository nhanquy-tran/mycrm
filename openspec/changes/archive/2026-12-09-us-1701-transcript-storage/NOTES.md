## Docs to update
- `docs/decisions/README.md`: add the row `| [0013](0013-transcripts.md) | Uploaded transcripts: untrusted text, kept until deleted, purged with their mailbox, quotes deleted with them | proposed |`.
- Feature map F-17: the completion review marks US-1701 built after merge (not edited in the spec PR).
- `docs/platform-notes.md`: the cascade from `capture_calendar_events` to `transcripts` relies on the table owner bypassing RLS (as for EVD-68).

## Summary
- Migration `0045_transcripts.sql`: both tables, forced RLS, grants (no update), audit triggers, `evidence_delete_for_source` trigger on `transcripts`, FK cascade from `capture_calendar_events`.
- `meetings`: `store.ts` (store, get, list, segments, delete), `routes.ts` (four routes, statuses per design). The insert policy needs `app.user_id`, which `storeTranscript` sets in its transaction.
- `start_seconds` is `double precision` so the driver returns a number.
- Verified: `meetings` tests (MTG-13..22) and the isolation harness pass against Postgres; `tsc`, eslint on changed files and the API build pass.
- Not run by me: root `npm run check` and `module-check.mjs` (the sandbox required approval for them); the CI run covers them.

## Follow-up
- Proposals with `source_type = 'transcript'` keep their `evidence_quote` after a transcript is deleted; a later issue decides redaction.
