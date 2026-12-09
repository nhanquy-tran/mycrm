## ADDED Requirements

### Requirement: REC-71 A meeting appears on the contact and deal timelines
The timeline of a contact SHALL include a `meeting` entry for each confirmed calendar event with an attendee equal, case-insensitively, to the contact's email, and a deal's timeline SHALL do so for its contact's email.

#### Scenario: REC-71 a contact timeline shows meetings with that attendee
- **GIVEN** a contact `Ann@Acme.test`, a confirmed event with attendee `ann@acme.test`, one with only `bob@acme.test`, and one cancelled event with attendee `ann@acme.test`
- **WHEN** a member gets the contact's timeline
- **THEN** exactly the first event appears as a `meeting` entry
- Test: `apps/api/src/capabilities/records/timeline-meetings.db.test.ts`

#### Scenario: REC-71 a deal timeline shows its contact's meetings
- **GIVEN** a deal whose contact is Ann and a confirmed event with attendee Ann's email
- **WHEN** a member gets the deal's timeline
- **THEN** the event appears as a `meeting` entry
- Test: `apps/api/src/capabilities/records/timeline-meetings.db.test.ts`

### Requirement: REC-72 A company shows meetings of its contacts and its domain
The timeline of a company SHALL include events with an attendee equal to a contact's email of the company or whose address domain equals the company's `domain` exactly, case-insensitively, and MUST NOT match subdomains or longer domains.

#### Scenario: REC-72 company meetings match contacts and the exact domain
- **GIVEN** a company with domain `Acme.test` and one contact `ann@mail.test`, and events with attendees `ann@mail.test`, `zed@acme.test`, `x@sub.acme.test` and `y@notacme.test`
- **WHEN** a member gets the company's timeline
- **THEN** exactly the events with `ann@mail.test` and `zed@acme.test` appear
- Test: `apps/api/src/capabilities/records/timeline-meetings.db.test.ts`

### Requirement: REC-73 Meeting entries carry what the calendar gave, null stays null
A `meeting` entry SHALL carry `summary`, `startsAt`, `endsAt` and `allDay`, with `at` equal to `startsAt`, and a null summary MUST stay null.

#### Scenario: REC-73 a meeting without a title and an all-day meeting still appear
- **GIVEN** a matching event with null summary and a matching all-day event
- **WHEN** a member gets the contact's timeline
- **THEN** the first entry has `summary` null, the second has `allDay` true, and the route answers 200
- Test: `apps/api/src/capabilities/records/timeline-meetings.db.test.ts`

### Requirement: REC-75 Meetings page with the other kinds
The merged timeline SHALL order `meeting` entries by `(at, kind, id)` descending alongside mail, notes and changes, and paging MUST repeat and skip none, including equal times.

#### Scenario: REC-75 paging across four kinds with equal times
- **GIVEN** a contact with 8 entries of mixed kinds, three of them (a meeting and two others) sharing one time
- **WHEN** a member pages with `limit=3` until `next` is null
- **THEN** all 8 entries are returned once, in order
- Test: `apps/api/src/capabilities/records/timeline-meetings.test.ts`

### Requirement: REC-76 A failing meetings read fails the timeline
If the meetings read fails, the timeline route SHALL answer 503 `{"error":"unavailable"}` with no entries, and MUST NOT log a summary or an address.

#### Scenario: REC-76 a throwing meetings source answers 503
- **GIVEN** a member and a meetings source that throws, other sources healthy
- **WHEN** the member gets a contact's timeline
- **THEN** it answers 503 `{"error":"unavailable"}`, the body has no `entries`, and the error log holds no summary or address
- Test: `apps/api/src/capabilities/records/timeline-meetings.test.ts`
