## ADDED Requirements

### Requirement: MTG-58 A summarised meeting shows its first three points on the timeline
A `meeting` entry whose calendar event has a summary (MTG-57) SHALL carry `transcriptId`, `pointCount` and `points`, the first three stored points as `{ text, cites }`, and MUST stay a single entry. This SHALL apply to the contact, company and deal timelines through the existing attendee matching (REC-71, REC-72). A meeting without a summary MUST have none of these three fields.

#### Scenario: MTG-58 contact, company and deal timelines show one summarised entry
- **GIVEN** a contact Ann, her company and a deal with her as contact, an event with attendee Ann and a `done` summary of 5 points, and a second event with attendee Ann and no summary
- **WHEN** a member gets the three timelines
- **THEN** each holds the first event once, with `transcriptId`, `pointCount` 5 and exactly the first 3 points with their `cites`, and the second event with none of the three fields
- Test: `apps/api/src/capabilities/records/timeline-summaries.db.test.ts`

#### Scenario: MTG-58 a record that matches no attendee gets no entry
- **GIVEN** a summarised event whose attendees match only Bob, and Ann's contact
- **WHEN** a member gets Ann's timeline
- **THEN** the event does not appear
- Test: `apps/api/src/capabilities/records/timeline-summaries.db.test.ts`

### Requirement: MTG-59 Enrichment does not change order or paging
The summary lookup SHALL run once per request, after the entries are merged and cut to the page, only with the ids of that page's `meeting` entries, and MUST NOT change order, `next` or the entries of other kinds. A page with no `meeting` entry MUST NOT call it.

#### Scenario: MTG-59 one lookup per page and the same paging as before
- **GIVEN** a contact with 8 entries of mixed kinds including 3 summarised meetings, two of them sharing a time with another entry, and a lookup double that counts calls
- **WHEN** a member pages with `limit=3` until `next` is null
- **THEN** all 8 entries come back once in the order of REC-75, each page calls the lookup once with only its own meeting ids, a page without a meeting makes no call, and the summarised meetings carry their points
- Test: `apps/api/src/capabilities/records/timeline-summaries.test.ts`

### Requirement: MTG-60 A failing summary lookup fails the timeline and logs no text
If the summary lookup fails, the timeline route SHALL answer 503 `{"error":"unavailable"}` with no `entries`, and MUST NOT log a summary point, a title or an address.

#### Scenario: MTG-60 a throwing lookup answers 503
- **GIVEN** a member, a contact with a summarised meeting, and a lookup that throws an error whose message holds a marker phrase
- **WHEN** the member gets the contact's timeline
- **THEN** it answers 503 `{"error":"unavailable"}`, the body has no `entries`, and no captured log line holds the marker phrase
- Test: `apps/api/src/capabilities/records/timeline-summaries.test.ts`

### Requirement: MTG-61 Members and viewers see summaries, other workspaces never
The timeline routes SHALL show the summary fields to members and viewers alike, MUST answer 401 without a session, and MUST NOT show another workspace's summary on a timeline.

#### Scenario: MTG-61 a viewer sees the summary and workspace B's summary stays hidden
- **GIVEN** workspace A with a summarised meeting for Ann, workspace B with a summarised meeting with the same attendee address, a viewer of A and a request without a session
- **WHEN** the viewer gets Ann's timeline and the unauthenticated request does
- **THEN** the viewer's entry holds A's points and none of B's text, and the other request answers 401
- Test: `apps/api/src/capabilities/records/timeline-summaries.db.test.ts`
