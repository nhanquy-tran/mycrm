Depends on: #304, #287, #314
Touches: meetings, memory, packages/db/migrations, apps/api/src/capabilities/meetings/routes.ts, apps/api/src/capabilities/meetings/index.ts, apps/api/src/capabilities/memory/index.ts, apps/api/src/capabilities/memory/handler.ts, apps/api/src/capabilities/memory/facts-write.ts, apps/api/src/app.ts

# US-1701 (part b): facts and proposals from a transcript, with evidence at the minute

Story: US-1701 (F-17). Implements #337 (split from #304). Requirement IDs: MTG-38..44, MTG-46..48, MTG-65..66.

## Why
After a meeting the CRM should learn what was said (budget, role, next date) with the quote and the minute behind each fact, under the same admission and evidence rules as mail. Part (a) (#304) gave evidence a `start_seconds` column and deletes quotes with a transcript; this part adds the extraction itself.

## What changes
- Router task `memory.extract_transcript` (`extractTranscriptTask`, declared in `memory`): segments and the contact list go in as data; facts come out citing a contact and a segment.
- `extractTranscriptFacts`: keeps only facts whose quote is in the cited segment, then admits (`internal_write`) as the AI (system) actor, so autonomy `suggest` and `off` apply (the route's session middleware enforces the calling person's role): `propose` stores one proposal, `do` writes facts with evidence at the segment minute.
- `transcriptContacts`: the contacts the extraction may attribute facts to (the linked event's attendees that match a contact email).
- `POST /transcripts/:id/facts` (member) runs it.
- The `internal_write` handler gains kind `memory.transcript_facts`: it rebuilds the quote from the transcript under `for share` and fails closed.
- Migration 0056: a meetings-owned `security definer` function that does the locked read of cited segments for the handler.
- Migration 0057: replaces `proposals_guard_transition` (0049 body plus one condition) so a stale transcript approval can reject with reason `source-removed`.
- A transcript proposal's payload holds the transcript id and, per fact, the segment position, start second and the quote's character offset and length in the segment, never transcript text. The quote the reviewer sees is exactly that substring.

## Out of scope
- Web UI for the button or the minute link; summaries (other US-1701 changes); audio or automatic extraction on upload.
- A new table, column or trigger: none is needed (see design, "No memory trigger"); the only database change is the read function.
- Companies and deals as fact subjects (contacts only).
