Depends on: #302
Touches: meetings, apps/api/src/capabilities/meetings/index.ts, apps/api/package.json, apps/worker/src/main.ts

# US-1701: Meeting summary with every point linked to the minute

## Why
Stored transcripts (#302) are long. A member needs a short summary in which every point points at the minute it came from, so it can be checked.

## What changes
- Router task `meeting.summarise` (declared in `meetings`): at most 10 points, each with text, the segment start times it cites and a quote copied from a cited segment.
- A point is kept only if every cited start time is a real segment of the transcript and its quote is found in a cited segment; other points are dropped.
- Table `transcript_summaries` (new, owned by `meetings`), one row per transcript, with a claim state and an attempt count; re-summarising replaces it.
- `POST /transcripts/:id/summary` (member) summarises or re-summarises now; `GET /transcripts/:id/summary` (member or viewer) reads it.
- A worker tick summarises transcripts that have no summary, a retryable held one (at most 3 attempts) or a stale claim.

## Out of scope
- Fact extraction, deal or contact proposals from a transcript, pages, editing a summary, summarising in another language, splitting transcripts longer than the input cap.
- Router and budget code in `packages/ai` is unchanged; the task lives in `meetings` like other capabilities' tasks.
