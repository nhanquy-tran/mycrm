## ADDED Requirements

### Requirement: REC-60 A record's timeline merges mail, notes and changes
`GET /records/contacts/:id/timeline`, `GET /records/companies/:id/timeline` and `GET /records/deals/:id/timeline` SHALL return the entries of that record newest first as `{ entries, next }`: released mail from the record's contact addresses (a company's contacts, a deal's contact), the record's notes, and the audit events of the record's own row.

#### Scenario: REC-60 a contact timeline merges mail, notes and changes newest first
- **GIVEN** a contact with an email, one released mail from that address, one note on the contact and the contact's create and update audit events, with distinct times
- **WHEN** a member gets the contact's timeline
- **THEN** it answers 200 with a `mail`, a `note` and two `change` entries ordered by time descending, and `next` is null
- Test: `apps/api/src/capabilities/records/timeline.db.test.ts`

#### Scenario: REC-60 company and deal timelines use their contacts' mail and their own notes
- **GIVEN** a company with two contacts that each sent a released mail, a note on the company, and a deal whose contact is one of them with a note on the deal
- **WHEN** a member gets the company's and the deal's timelines
- **THEN** the company shows both mails and its note, and the deal shows only its contact's mail and its own note
- Test: `apps/api/src/capabilities/records/timeline.db.test.ts`

### Requirement: REC-61 Only released mail from the record's addresses appears
The mail source SHALL include only items with status `released` whose sender address equals, case-insensitively, a contact email of the record, where the sender address is the part inside `<...>` when `sender` holds a display name (`Ann <ann@acme.test>`) and the trimmed `sender` otherwise; it MUST NOT include held items or other senders.

#### Scenario: REC-61 held mail and other senders are left out
- **GIVEN** a contact `Ann@Acme.test` with a released mail from `ann@acme.test`, a held mail from the same address and a released mail from `bob@acme.test`
- **WHEN** a member gets Ann's timeline
- **THEN** exactly the one released mail from `ann@acme.test` appears
- Test: `apps/api/src/capabilities/records/timeline.db.test.ts`

#### Scenario: REC-61 a sender stored with a display name still matches
- **GIVEN** a contact `ann@acme.test` with released mails whose `sender` is `Ann Lee <Ann@Acme.test>` and ` ann@acme.test `, and a released mail whose `sender` is `Ann <ann@other.test>`
- **WHEN** a member gets Ann's timeline
- **THEN** exactly the first two mails appear
- Test: `apps/api/src/capabilities/records/timeline.db.test.ts`

### Requirement: REC-62 Change entries carry who and which columns, never values
A `change` entry SHALL carry `operation`, `changedColumns`, actor kind and actor id of an audit event for the record's own row, and MUST NOT carry any column value.

#### Scenario: REC-62 a change entry names columns and actor only
- **GIVEN** member M patches a contact's `title`
- **WHEN** a viewer gets the contact's timeline
- **THEN** the newest `change` entry has operation `update`, `changedColumns` containing `title`, actor kind `person` and M's id, and no field holding the new title
- Test: `apps/api/src/capabilities/records/timeline.db.test.ts`

### Requirement: REC-63 Missing fields never block an entry
A mail with a null subject or snippet SHALL appear with those fields null, and a record with no email SHALL have no mail entries and still return its notes and changes.

#### Scenario: REC-63 null mail fields and a contact without email still answer 200
- **GIVEN** a released mail with null subject and snippet from a contact's address, and a second contact with no email and no notes
- **WHEN** a member gets both timelines
- **THEN** the first has the mail entry with `subject` and `snippet` null, and the second has only its create change entry
- Test: `apps/api/src/capabilities/records/timeline.db.test.ts`

### Requirement: REC-64 Timelines page by a stable keyset
The timeline SHALL return at most `limit` entries (1..100, default 50), ordered `(at, kind, id)` descending, with a `next` cursor that skips no entry and repeats none, including entries with equal times; a malformed cursor or `limit` MUST answer 400 before any query.

#### Scenario: REC-64 paging with equal times repeats and skips nothing
- **GIVEN** a contact with 7 mail, note and change entries, three of them with the same time
- **WHEN** a member pages with `limit=3` until `next` is null
- **THEN** all 7 entries are returned exactly once, in order
- Test: `apps/api/src/capabilities/records/timeline.test.ts`

#### Scenario: REC-64 bad cursor and limit answer 400 without a query
- **GIVEN** a member and sources that record their calls
- **WHEN** the member gets a timeline with cursor `not-a-cursor`, `limit=0`, `limit=101` and `limit=abc`
- **THEN** all four answer 400 and no source was called
- Test: `apps/api/src/capabilities/records/timeline.test.ts`

### Requirement: REC-65 Missing, foreign and malformed record ids answer 404
A timeline request for a non-uuid id, a missing record or another workspace's record SHALL answer 404, and a timeline MUST NOT contain another workspace's mail, notes or changes.

#### Scenario: REC-65 other workspaces' records and data are invisible
- **GIVEN** a member of workspace A, a contact in B with mail, a note and changes, and in A a contact with the same email address as B's
- **WHEN** the member gets B's contact timeline, the non-uuid id `nope`, and A's contact timeline
- **THEN** the first two answer 404, and A's timeline contains none of B's mail, notes or changes
- Test: `apps/api/src/capabilities/records/timeline.db.test.ts`

### Requirement: REC-66 Viewers and members read, no session is refused
The timeline routes SHALL admit viewers and members and answer 401 without a session.

#### Scenario: REC-66 a viewer reads and no session is refused
- **GIVEN** a viewer V of workspace A with a contact
- **WHEN** V gets the contact's timeline, and a request without a session does
- **THEN** V gets 200 and the anonymous request gets 401
- Test: `apps/api/src/capabilities/records/timeline.test.ts`

### Requirement: REC-67 A failing source fails the whole timeline
If any source or the record lookup fails, or a company has more than 500 distinct contact emails, the route SHALL answer 503 `{"error":"unavailable"}` with no entries, and MUST NOT return a partial timeline, drop addresses or log mail text.

#### Scenario: REC-67 one failing source answers 503 with no entries
- **GIVEN** a member and sources where the mail source throws
- **WHEN** the member gets a contact's timeline
- **THEN** it answers 503 `{"error":"unavailable"}`, the body has no `entries`, and the error log holds no subject or snippet
- Test: `apps/api/src/capabilities/records/timeline.test.ts`

#### Scenario: REC-67 a company with more than 500 contact emails answers 503
- **GIVEN** a member and a company whose contact-email read returns 501 distinct addresses, with sources that record their calls
- **WHEN** the member gets the company's timeline
- **THEN** it answers 503 `{"error":"unavailable"}` with no `entries`, and no mail, note or audit source was called
- Test: `apps/api/src/capabilities/records/timeline.test.ts`
