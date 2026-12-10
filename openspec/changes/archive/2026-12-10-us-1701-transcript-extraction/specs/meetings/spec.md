## ADDED Requirements

### Requirement: MTG-40 The transcript contact list is the linked event's attendees that match contacts
`transcriptContacts` SHALL return at most 10 contacts of the workspace whose email equals, case-insensitively, an attendee of the transcript's linked calendar event, ordered by id. A transcript with no event or no match gives an empty list and no model call is made.

#### Scenario: MTG-40 only matching attendees become contacts
- **GIVEN** a transcript linked to an event with attendees `Ann@Acme.test` and `zed@other.test`, a contact `ann@acme.test`, and a transcript with no event
- **WHEN** `transcriptContacts` runs for each (test file `apps/api/src/capabilities/meetings/contacts.db.test.ts`)
- **THEN** the first returns Ann's contact only and the second returns none

### Requirement: MTG-41 A member extracts facts through the admission function
`POST /transcripts/:id/facts` SHALL, for a member (the route's session middleware enforces the role), call `admit` for `internal_write` as the AI (system) actor, so the autonomy level (`suggest`, `off`) applies to the AI-written facts (ADR-0005); the transaction, audit and fact writes run as the calling person. On `propose` it MUST store one pending proposal and write no fact; on `do` it SHALL write the facts with evidence at the segment minute. It answers 200 with `status`, `proposalId` and `written`.

#### Scenario: MTG-41 suggest stores a proposal and do writes facts at the minute
- **GIVEN** a transcript with a matched contact, a model returning one supported fact at segment 3 (second 120), and autonomy first `suggest`, then `do`
- **WHEN** a member posts to `/transcripts/:id/facts` in each case (test file `apps/api/src/capabilities/meetings/facts.routes.db.test.ts`)
- **THEN** the first answers 200 `done` with a `proposalId` and no fact; the second answers 200 `done` with `written` 1 and a fact whose evidence `start_seconds` is 120

### Requirement: MTG-42 Every extraction failure has a status
The route MUST answer: no session 401, a viewer 403, a non-uuid `:id` 404 before any query, a missing or other workspace's transcript 404, a transcript purged during the run 404, no matching contact or an event or contact purged during the run 200 `no_contacts`, a refusing admission 403 `not_admitted`, a model skip code (such as `cap_reached` for a closed cost gate or `refused_injection` for unusable output) 200 `skipped` with that code, and a database or provider failure 503 `unavailable`. A validation problem MUST NOT answer 503.

#### Scenario: MTG-42 each case answers its status and writes nothing
- **GIVEN** the cases above, including an event deleted after the contacts were read and a transcript deleted before the write
- **WHEN** each request is sent (test file `facts.routes.db.test.ts`)
- **THEN** the statuses are 401, 403, 404, 404, 404, 200 `no_contacts`, 403, 200 `skipped` (`cap_reached`, then `refused_injection`) and 503 as listed, and no proposal, fact or evidence exists from them

### Requirement: MTG-44 A pending proposal blocks a second run and a reject allows one
The proposal dedupe key SHALL be `memory.transcript:<transcriptId>:<prev>` where `prev` is the id of the newest proposal for that transcript or `first`. While the newest is pending the route MUST answer 200 `pending_exists` with its id and make no model call; after it is rejected a new run SHALL store a new proposal. Two concurrent first runs MUST leave one proposal.

#### Scenario: MTG-44 pending blocks, reject unblocks, concurrent runs make one
- **GIVEN** a transcript with a matched contact and autonomy `suggest`
- **WHEN** a member runs the route twice, rejects the proposal, runs it again, and in another transcript runs it twice at once (test file `facts.routes.db.test.ts`)
- **THEN** the second run answers `pending_exists` with the same id and the model was called once, the run after the reject stores a second proposal, and the concurrent pair leaves one proposal
