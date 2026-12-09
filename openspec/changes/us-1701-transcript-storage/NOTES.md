## Docs to update
- `docs/decisions/README.md`: add the row `| [0013](0013-transcripts.md) | Uploaded transcripts: untrusted text, kept until deleted, purged with their mailbox, quotes deleted with them | proposed |`.
- Feature map F-17: the completion review marks US-1701 built after merge (not edited in the spec PR).
- `docs/platform-notes.md`: the cascade from `capture_calendar_events` to `transcripts` relies on the table owner bypassing RLS (as for EVD-68).

## Follow-up
- Proposals with `source_type = 'transcript'` keep their `evidence_quote` after a transcript is deleted; a later issue decides redaction.
