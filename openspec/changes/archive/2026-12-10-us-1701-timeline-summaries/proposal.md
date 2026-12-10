Depends on: #302, #303
Touches: records, meetings, apps/api/src/app.ts, apps/api/src/capabilities/records/routes.ts, apps/api/src/capabilities/records/timeline.ts, apps/api/src/capabilities/meetings/index.ts, packages/shared/src/records.ts

# US-1701: Timeline shows meeting summaries

## Why
A meeting entry on a timeline (REC-71..73) shows only the calendar title. Once a transcript of that meeting is summarised (#303), the member should see what was said without leaving the record.

## What changes
- `meetings` exports `listEventSummaries` (no migration or new table): for a list of calendar event ids, the newest transcript linked to each whose summary is `done` with at least one point.
- A `meeting` timeline entry of such an event gains `transcriptId`, `pointCount` and its first three points (`text`, `cites`). It stays one entry; contact, company and deal timelines get it by the existing attendee matching.
- `recordsRoutes` takes the lookup as an argument (wired in `app.ts`), so `records` does not import `meetings` (which imports `records`).
- A failing lookup fails the whole timeline (503), as REC-76 does.

## Out of scope
- Any page or web change: no timeline UI and no meeting page exist yet. The entry carries `transcriptId` and the cites (start seconds) so a later page can link to the meeting and the minute.
- Entries for transcripts with no calendar event, summaries with no points, held or claimed summaries, changing the summary or the matching rules.
