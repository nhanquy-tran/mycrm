## Purpose

Capture holds every incoming mail item in a per-workspace queue until its sender and thread checks pass, and continuously pulls new mail and calendar events from each connected mailbox into the queue and the calendar store, so records stay current without effort.

## ADDED Requirements

### Requirement: CAP-40 Sync data is deletable only inside its workspace, and only held mail
`mycrm_app` SHALL be able to delete `capture_sync_state` and `capture_calendar_events` rows and `capture_items` rows with `status = 'held'` of the current workspace. A row of another workspace, a released `capture_items` row, and every row with no workspace set MUST NOT be deletable.

#### Scenario: CAP-40 another workspace, no workspace and released mail cannot be deleted
- **GIVEN** a cursor, a calendar event, a held item and a released item in workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it deletes all rows of each table, and then with no workspace set it deletes all rows of each table
- **THEN** A's cursor, event and held item are gone, A's released item and all of B's rows remain, and the unset deletes remove 0 rows

### Requirement: CAP-41 Disconnecting purges that account's sync state, calendar events and held mail
Disconnecting a Google mailbox SHALL, in the same transaction that deletes the connection, delete the workspace's `capture_sync_state` and `capture_calendar_events` rows for that account email and its held `capture_items` whose source id starts with `<account_email>:`. Released items, other accounts' rows and other workspaces' rows MUST remain.

#### Scenario: CAP-41 disconnect deletes only that account's cursors, events and held mail
- **GIVEN** member U connected as `a@x.com` in workspace A with a gmail and a calendar cursor, two events, two held mails and one released mail for `a@x.com`, plus the same kinds of rows for `b@x.com` in A and for `a@x.com` in workspace B
- **WHEN** U disconnects with `confirm=true`
- **THEN** the answer is 200 with purged counts 2 events, 2 held mails and 2 cursors, the connection is gone, and the released `a@x.com` mail, all `b@x.com` rows and all workspace B rows remain

#### Scenario: CAP-41 a source id that only resembles the email is not deleted
- **GIVEN** U connected as `a_x@x.com` in A with a held mail `a_x@x.com:m1`, and a held mail `abx@x.com:m2` in A
- **WHEN** U disconnects with `confirm=true`
- **THEN** `a_x@x.com:m1` is deleted and `abx@x.com:m2` remains

### Requirement: CAP-42 The purge and the connection delete succeed or fail together
If any purge statement or the in-use check fails, the transaction SHALL roll back, the connection and all its data MUST remain, the route SHALL answer 503 `unavailable` and MUST NOT revoke the token.

#### Scenario: CAP-42 a failing purge keeps the connection and the data
- **GIVEN** U connected with cursors, events and held mail, and a purge that throws
- **WHEN** U disconnects with `confirm=true`
- **THEN** the answer is 503 `unavailable`, the connection row and all sync rows remain, and no revoke request reached the stub

### Requirement: CAP-43 A mailbox still connected by another member is not purged
When another member of the workspace still has a Google connection with the same account email, disconnecting SHALL delete only the caller's connection and MUST NOT delete the shared cursors, events or held mail.

#### Scenario: CAP-43 disconnect keeps shared mailbox data while another member is connected
- **GIVEN** members U1 and U2 of workspace A both connected as `shared@x.com`, with a cursor, an event and a held mail for it
- **WHEN** U1 disconnects with `confirm=true`
- **THEN** U1's connection is gone, U2's remains, the cursor, event and held mail remain, and the answer reports purged counts of 0

### Requirement: CAP-44 Disconnect needs a confirmation that names what will be deleted
`GET /connections/google/impact` SHALL return the account email and the counts of calendar events, held mails and sync cursors that a disconnect would delete, with `shared` true and counts 0 when another member keeps the mailbox. `DELETE /connections/google` without `confirm=true` MUST answer 400 `confirmation_required` and change nothing.

#### Scenario: CAP-44 impact names the counts and an unconfirmed delete changes nothing
- **GIVEN** U connected as `a@x.com` with 3 events, 2 held mails and 2 cursors
- **WHEN** U requests the impact, then sends `DELETE /connections/google` and `DELETE /connections/google?confirm=yes`
- **THEN** the impact is `{ accountEmail: "a@x.com", calendarEvents: 3, heldMail: 2, syncCursors: 2, shared: false }`, both deletes answer 400 `confirmation_required`, and the connection and all rows remain

### Requirement: CAP-45 A repeated or concurrent disconnect purges nothing extra
A disconnect that finds no connection SHALL answer 404 `not_connected` and MUST NOT delete any sync data; of two concurrent disconnects by the same member exactly one succeeds. Without a session the route MUST answer 401.

#### Scenario: CAP-45 two concurrent disconnects: one purges, the other answers 404
- **GIVEN** U connected with sync rows
- **WHEN** two `DELETE /connections/google?confirm=true` run concurrently, and one more is sent without a session
- **THEN** one answers 200, the other 404 `not_connected`, the request without a session 401, and the sync rows were deleted once

### Requirement: CAP-46 Purge deletes are audited with ids only
Every row removed by a disconnect SHALL produce an audit event with the member as the person actor, carrying row ids and no calendar summary, subject or snippet.

#### Scenario: CAP-46 purged rows appear in the audit log without personal text
- **GIVEN** U connected with an event whose summary is "Salary review" and a held mail whose subject is "Offer letter"
- **WHEN** U disconnects with `confirm=true`
- **THEN** `audit_events` has delete events for the connection, the event, the held mail and the cursors with actor kind `person` and id U, and no audit row contains "Salary review" or "Offer letter"

### Requirement: CAP-47 Revoke failure or an unreadable token never blocks the purge
After the transaction commits the route SHALL revoke the token at Google best effort, and a failed revoke or an undecryptable token MUST NOT undo or prevent the purge.

#### Scenario: CAP-47 a failing revoke still leaves the data purged
- **GIVEN** U connected with sync rows and a stub revoke endpoint answering 500
- **WHEN** U disconnects with `confirm=true`
- **THEN** the answer is 200 with `revoked: false`, and the connection and the account's sync rows are gone

### Requirement: CAP-48 An account with no synced data disconnects cleanly
Disconnecting an account that has no cursors, events or held mail SHALL succeed with purged counts of 0, and held mail whose subject and snippet are null MUST be deleted like any other.

#### Scenario: CAP-48 disconnect with nothing synced and with null-field mail
- **GIVEN** U connected with no sync rows, and V connected with one held mail whose subject and snippet are null
- **WHEN** each disconnects with `confirm=true`
- **THEN** U's answer is 200 with all counts 0, and V's answer is 200 with held mail count 1 and the mail deleted
