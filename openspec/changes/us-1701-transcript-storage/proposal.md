Depends on: #301
Touches: meetings, apps/api/src/app.ts, apps/api/src/capabilities/meetings/index.ts

# US-1701: Store uploaded transcripts, linked to a calendar meeting

## Why
The readers of #301 turn a file into segments but nothing keeps them. Members need to upload a transcript, tie it to the meeting it came from, and remove it again, with the same privacy rules as mail.

## What changes
- Tables `transcripts` and `transcript_segments` (new, owned by `meetings`) under forced RLS.
- `POST /transcripts` (member): raw file body, optional `calendarEventId` and `dealId`; parsed with `readTranscript`, stored in one transaction.
- `GET /transcripts`, `GET /transcripts/:id`, `GET /transcripts/:id/segments` (member or viewer); attendees of a linked meeting that match a contact email are returned as `matchedAttendees`.
- `DELETE /transcripts/:id` by the uploader or an admin; it deletes the segments and the quotes taken from the transcript.
- Disconnecting a mailbox deletes the transcripts linked to that mailbox's calendar events (database cascade from `capture_calendar_events`).
- Proposed ADR 0013: stored transcript text, retention and deletion.

## Out of scope
- Summaries, fact extraction, proposals from transcripts, pages, Teams `.docx`, editing a transcript or its links after upload, re-linking, de-duplicating repeated uploads.
- Proposals already created from a transcript keep their `evidence_quote` (decided history); a follow-up issue decides their redaction.
