Depends on: #63, #72
Touches: capture, records, apps/api/src/capabilities/capture, apps/api/src/capabilities/records, packages/shared/src/records.ts, packages/db/migrations

# Meetings in the record timeline

Story: US-0603 · Feature: F-06 · Requirement IDs: REC-70..79

## Why

Calendar sync (#72) stores events without who attended, so the timeline (#63) cannot show a meeting on the right contact or company. This change stores attendee addresses per event and adds `meeting` entries to the timeline. `Depends on` is the issue's #63 (the timeline it extends) and #72 (the table it alters).

## What changes

- Migration `NNNN_capture_attendees.sql`: `capture_calendar_events.attendees text[] not null default '{}'`, a GIN index, and `attendees` added to the store's column-limited update grant.
- `syncCalendar` (#72) stores each event's attendee addresses (attendees plus organizer), trimmed, lowercased, de-duplicated, at most 200.
- `capture` exports `listMeetings` (through its `index.ts`); the timeline routes (#63) merge its entries as a fourth kind, `meeting` (`TimelineEntryView` gains it), through `mergeTimeline`.
- A meeting belongs to a contact when an attendee equals the contact's email, to a deal through its contact, and to a company when an attendee equals one of its contacts' emails or the attendee's domain equals the company's `domain`.

## Out of scope

- Creating contacts from attendees, attendee names or response status, RSVP, meeting links, transcripts.
- Re-fetching events synced before this change (they stay without attendees until Google sends them again).
- Any web UI; per-user calendar visibility (workspace-wide, as #72).
