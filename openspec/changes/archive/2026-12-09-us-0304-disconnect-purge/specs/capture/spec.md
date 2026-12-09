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
Disconnecting a Google mailbox SHALL, in the same transaction that deletes the connection, delete the workspace's `capture_sync_state` and `capture_calendar_events` rows for that account email and its held `capture_items` whose source id starts with `<account_email>:`. Released items, other accounts' rows and other workspaces' rows MUST remain. A sync that read its targets before the disconnect committed MUST NOT write cursors, events or held mail for that account afterwards: sync writes take the same per-mailbox lock as the purge and write nothing once no connection uses the email.

#### Scenario: CAP-41 disconnect deletes only that account's cursors, events and held mail
- **GIVEN** member U connected as `a_x@x.com` in workspace A with a gmail and a calendar cursor, two events, two held mails (one with null subject and snippet) and one released mail for `a_x@x.com`, a held mail `abx@x.com:m2` in A, plus the same kinds of rows for `b@x.com` in A and for `a_x@x.com` in workspace B
- **WHEN** U disconnects with `confirm=true`
- **THEN** the answer is 200 with purged counts 2 events, 2 held mails and 2 cursors, the connection is gone, and the released `a_x@x.com` mail, `abx@x.com:m2`, all `b@x.com` rows and all workspace B rows remain

#### Scenario: CAP-41 a sync that read its targets before the disconnect writes nothing back
- **GIVEN** U connected as `race@x.com` with cursors, events and held mail, and a sync for it that has listed its targets
- **WHEN** U disconnects with `confirm=true` before the sync fetches from Google, and the sync then writes a new mail, event and cursors
- **THEN** no connection, cursor, event or held mail for `race@x.com` remains

### Requirement: CAP-42 The purge and the connection change succeed or fail together
If any purge statement or the in-use check fails, the transaction SHALL roll back and the connection and all its data MUST remain. A disconnect SHALL answer 503 `unavailable` and MUST NOT revoke the token; a reconnect SHALL redirect with `error=unavailable` and revoke only the new token.

#### Scenario: CAP-42 a failing purge keeps the connection and the data
- **GIVEN** U connected as `a@x.com` with cursors, events and held mail, and a purge that throws
- **WHEN** U disconnects with `confirm=true`, and then completes a connect callback as `b@x.com`
- **THEN** the disconnect answers 503 `unavailable` and no revoke request reached the stub; the callback redirects to `/settings/connections?error=unavailable` and only the new token was revoked; U's connection is still `a@x.com` and all sync rows remain

### Requirement: CAP-43 A mailbox still connected by another member is not purged
When another member of the workspace still has a Google connection with the same account email, disconnecting SHALL delete only the caller's connection and MUST NOT delete the shared cursors, events or held mail. Disconnects of the same mailbox by different members SHALL be serialised, so the last one to commit sees no other connection and purges.

#### Scenario: CAP-43 disconnect keeps shared mailbox data while another member is connected
- **GIVEN** members U1 and U2 of workspace A both connected as `shared@x.com`, with a cursor, an event and a held mail for it
- **WHEN** U1 disconnects with `confirm=true`
- **THEN** U1's connection is gone, U2's remains, the cursor, event and held mail remain, and the answer reports purged counts of 0

#### Scenario: CAP-43 two members disconnecting the same mailbox at once leave nothing behind
- **GIVEN** members U1 and U2 of workspace A both connected as `shared@x.com`, with a cursor, an event and a held mail for it
- **WHEN** U1 and U2 disconnect with `confirm=true` concurrently
- **THEN** both answer 200, exactly one reports non-zero purged counts, and no connection, cursor, event or held mail for `shared@x.com` remains in A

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

### Requirement: CAP-48 An account with no synced data disconnects cleanly
Disconnecting an account that has no cursors, events or held mail SHALL succeed with purged counts of 0, and held mail whose subject and snippet are null MUST be deleted like any other (CAP-41).

#### Scenario: CAP-48 disconnect with nothing synced
- **GIVEN** U connected with no sync rows
- **WHEN** U disconnects with `confirm=true`
- **THEN** the answer is 200 with all purged counts 0 and the connection is gone

### Requirement: CAP-49 Reconnecting with a different account purges the old account's data
When a member completes the Google connect callback with an account email different from the one stored for their connection, the same transaction that replaces the connection SHALL purge the old email's cursors, calendar events and held mail, unless another member of the workspace still has the old email connected. Reconnecting with the same email MUST NOT purge anything.

#### Scenario: CAP-49 a different account purges the old data, the same account keeps it
- **GIVEN** U connected as `a@x.com` and V connected as `v@x.com` in workspace A, each with a cursor, an event and a held mail for their email
- **WHEN** U completes a connect callback as `b@x.com` and V completes a connect callback as `v@x.com` again
- **THEN** U's connection is `b@x.com` and no cursor, event or held mail for `a@x.com` remains, and V's connection and all `v@x.com` rows remain
