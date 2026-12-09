Depends on: #302, #287
Touches: meetings, memory, evidence, apps/api/src/capabilities/meetings/index.ts, apps/api/src/capabilities/meetings/routes.ts, apps/api/src/capabilities/memory/index.ts, apps/api/src/capabilities/memory/facts-write.ts, apps/api/src/capabilities/memory/handler.ts, apps/api/src/capabilities/memory/tasks.ts, apps/api/src/capabilities/evidence/store.ts, apps/api/src/capabilities/evidence/routes.ts, apps/api/src/capabilities/evidence/field-evidence.ts, packages/shared/src/records.ts

# US-1701: Meetings update the CRM: facts and proposals with evidence at the minute

## Why
Stored transcripts (#302) hold what customers said, but nothing reaches the contact's facts. The mail extraction (MEM-10..19) already turns text into evidence-backed facts under admission; the same path should run on a transcript so the why? popover can show the quote and the minute.

## What changes
- Router task `memory.extract_transcript` (declared in `memory`, data class `transcript`): from masked transcript segments and up to 10 candidate contacts it returns at most 5 facts, each with a contact ref, predicate, object, the start second of its segment, a quote and a confidence.
- `extractTranscriptFacts` (in `memory`) keeps a fact only when the start second is a real segment and its quote occurs in that segment, then runs the same admission, `writeFacts` and proposal path as mail with source type `transcript`. The stored quote is that segment's text (at most 500 chars) plus the start second.
- Column `field_values.start_seconds` (nullable integer, migration); the evidence value and history routes return it as `startSeconds`.
- `POST /transcripts/:id/facts` (member) runs the extraction now. Candidate contacts are the contacts matching the linked event's attendees (as MTG-14).
- Deleting a transcript also deletes or blanks the quotes copied into proposals.

## Out of scope
- Automatic extraction on upload or by a worker tick (no claim state or retries); a person runs it from the route.
- Showing the minute in the web popover or linking to the meeting page (the API returns the start second and `sourceId`).
- Facts about speakers who are not matched contacts, deal or stage proposals from a transcript.
- Changing the mail extraction, the summary (#303) or review items.
