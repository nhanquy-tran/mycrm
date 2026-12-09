## ADDED Requirements

### Requirement: REC-70 Calendar sync stores each event's attendee addresses
`syncCalendar` SHALL store for every confirmed event the attendee and organizer email addresses, trimmed, lowercased, de-duplicated and limited to 200, and MUST store an empty list when the payload has none, is malformed or the event is cancelled, without failing the upsert.

#### Scenario: REC-70 attendee and organizer addresses are stored normalised
- **GIVEN** a calendar page with an event whose attendees are ` Ann@Acme.test `, `ann@acme.test` and `bob@acme.test` and whose organizer is `carol@acme.test`
- **WHEN** the sync stores the page
- **THEN** the event's `attendees` hold exactly `ann@acme.test`, `bob@acme.test` and `carol@acme.test`
- Test: `apps/api/src/capabilities/capture/attendees.test.ts`

#### Scenario: REC-70 missing, malformed and cancelled events store an empty list
- **GIVEN** a page with an event without `attendees`, one whose `attendees` is a string, and a cancelled event
- **WHEN** the sync stores the page
- **THEN** all three rows exist with `attendees` empty and the sync token advances
- Test: `apps/api/src/capabilities/capture/attendees.test.ts`

### Requirement: REC-74 Meetings never cross workspaces
`listMeetings` SHALL return only confirmed events of the given workspace and none when no workspace is set.

#### Scenario: REC-74 another workspace's events are invisible
- **GIVEN** workspace B with an event whose attendee equals the email of a contact in workspace A
- **WHEN** `listMeetings` runs for A with that address, and with no workspace set
- **THEN** A's call returns no event and the unset call returns no rows
- Test: `apps/api/src/capabilities/capture/meetings.db.test.ts`
