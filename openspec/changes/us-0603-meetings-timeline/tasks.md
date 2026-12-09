## 1. Database
- [ ] 1.1 Migration `NNNN_capture_attendees.sql` (column, check, GIN index, update grant).

## 2. Capture
- [ ] 2.1 `syncCalendar` stores normalised attendee addresses.
- [ ] 2.2 `listMeetings`, exported from `capture/index.ts`.

## 3. Records
- [ ] 3.1 `TimelineEntryView` `meeting` kind; timeline routes call `listMeetings` and merge via `mergeTimeline`; company domain and addresses.

## 4. Tests
- [ ] 4.1 `capture/attendees.test.ts`, `capture/meetings.db.test.ts`, `records/timeline-meetings.test.ts`, `records/timeline-meetings.db.test.ts`; titles as in the specs.
