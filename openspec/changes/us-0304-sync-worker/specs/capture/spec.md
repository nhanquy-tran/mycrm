## Purpose

Capture holds every incoming mail item in a per-workspace queue until its sender and thread checks pass, and continuously pulls new mail and calendar events from each connected mailbox into the queue and the calendar store, so records stay current without effort.

## ADDED Requirements

### Requirement: CAP-20 Sync state is tenant data under forced RLS
The `capture_sync_state` table SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace. A row from another workspace MUST be invisible and unchangeable, and with no workspace set nothing MUST be visible.

#### Scenario: CAP-20 another workspace and no workspace see no sync state
- **GIVEN** cursor rows for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects all rows, updates B's cursor and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its own rows, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: CAP-21 Calendar events are tenant data under forced RLS
The `capture_calendar_events` table SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace, with the same isolation as `capture_sync_state`.

#### Scenario: CAP-21 another workspace and no workspace see no calendar events
- **GIVEN** calendar events for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects all rows, updates B's event summary and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its own rows, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: CAP-22 A first mail sync enqueues new mail and then persists the cursor
`syncGmail` SHALL, for an account with no stored cursor, fetch the mailbox and enqueue each message through the capture queue's `insertHeldItem` with its provider message id, sender, subject and snippet, and MUST store the latest history id as the cursor only after the messages are enqueued.

#### Scenario: CAP-22 a first sync with no cursor enqueues all new mail and stores the history id
- **GIVEN** workspace A with a connected Google account and no cursor, and a stub Gmail API returning two messages m1 and m2 with latest history id H1
- **WHEN** `syncGmail` runs for the account
- **THEN** `capture_items` has two held rows for m1 and m2 with their sender, subject and snippet, and `capture_sync_state` has one row for the account with channel `gmail` and cursor H1

### Requirement: CAP-23 A mail sync with a cursor is incremental
`syncGmail` SHALL, for an account with a stored cursor, fetch only the changes after that history id and MUST advance the cursor to the new latest history id after enqueuing the new messages.

#### Scenario: CAP-23 a sync with a cursor fetches only the changes after it
- **GIVEN** workspace A with cursor H1 stored and a stub Gmail API returning one new message m3 since H1 with latest history id H2
- **WHEN** `syncGmail` runs for the account
- **THEN** the stub's history request used start history id H1, only m3 is enqueued (m1 and m2 unchanged), and the cursor is now H2

### Requirement: CAP-24 A failed or expired mail fetch neither loses nor loops
When the provider fetch fails, `syncGmail` SHALL leave the cursor unchanged and MUST NOT enqueue any message, so a later run re-fetches the same changes; the queue's uniqueness MUST then keep one row per message. When Gmail answers the history request with 404 (the stored history id has expired), `syncGmail` SHALL fall back to the no-cursor sync once in the same run and store its new history id, and MUST NOT request the expired history id again.

#### Scenario: CAP-24 a failed fetch keeps the cursor and the next run resumes without duplicates
- **GIVEN** workspace A with cursor H1 and a stub Gmail API that returns a provider error on the first call and then returns message m3 since H1 with history id H2
- **WHEN** `syncGmail` runs twice for the account
- **THEN** after the first run the cursor is still H1 and no new row was enqueued, and after the second run m3 is enqueued exactly once and the cursor is H2

#### Scenario: CAP-24 an expired history id falls back to a full sync once
- **GIVEN** workspace A with cursor H0 and m1 already queued, and a stub Gmail API whose history request for H0 returns 404 and whose full listing returns m1 and m4 with latest history id H5
- **WHEN** `syncGmail` runs twice for the account
- **THEN** the history request for H0 was made exactly once, m1 still has one row, m4 is enqueued once, and the cursor is H5 after the first run; the second run requests history from H5

### Requirement: CAP-25 Calendar events sync incrementally and store before advancing
`syncCalendar` SHALL fetch calendar changes through the provider's sync token, store each event (upsert by source id) and MUST advance the sync token only after the events are stored; a later run with the stored token SHALL update only the events that changed. A failed fetch MUST leave the sync token unchanged. When Calendar answers 410 Gone for the stored token, `syncCalendar` SHALL clear it and run one full sync in the same run, upserting the events and storing the new token.

#### Scenario: CAP-25 the calendar channel stores events then advances its sync token
- **GIVEN** workspace A with a connected Google account and no calendar cursor, and a stub Calendar API returning events e1 and e2 with sync token T1, and on a second call with token T1 returning an updated e2 with sync token T2
- **WHEN** `syncCalendar` runs twice for the account
- **THEN** after the first run `capture_calendar_events` has rows for e1 and e2 and the cursor is T1; after the second run the e2 row is updated, no second row for e2 exists, and the cursor is T2

#### Scenario: CAP-25 a failed calendar fetch keeps the sync token
- **GIVEN** workspace A with calendar cursor T1 and a stub Calendar API returning a provider error
- **WHEN** `syncCalendar` runs for the account
- **THEN** the cursor is still T1 and no new event row is stored

#### Scenario: CAP-25 a 410 Gone sync token triggers one full resync
- **GIVEN** workspace A with calendar cursor T1 and a stored event e1, and a stub Calendar API that answers 410 for T1 and whose full listing returns an updated e1 and a new e3 with sync token T9
- **WHEN** `syncCalendar` runs for the account
- **THEN** the request with T1 was made exactly once, e1 has one updated row, e3 is stored, and the cursor is T9

### Requirement: CAP-26 One calendar event row per event id per workspace
The database SHALL allow at most one `capture_calendar_events` row per `(workspace_id, account_email, source_id)`, so re-syncing the same event never duplicates it, including two concurrent syncs.

#### Scenario: CAP-26 two concurrent syncs of the same event keep one row
- **GIVEN** no event row for source id e1 in workspace A
- **WHEN** two transactions upsert `(A, account, e1)` concurrently
- **THEN** exactly one row for e1 remains and the second upsert updates it without error

### Requirement: CAP-27 An account whose token cannot be read or refreshed is skipped
When the refresh token for an account cannot be decrypted (the connections capability's `readRefreshToken` throws and marks the connection `error`) or cannot be exchanged for an access token, the sync SHALL skip that account without enqueuing or advancing its cursor, and MUST NOT stop the sync of other accounts. A connection marked `error` MUST NOT be listed as a sync target until it is reconnected.

#### Scenario: CAP-27 accounts whose token cannot be decrypted or refreshed are skipped and the others still sync
- **GIVEN** workspace A with three connected users: u1 whose stored token cannot be decrypted, u2 whose token exchange fails, and u3 whose exchange succeeds and whose Gmail returns one new message
- **WHEN** the sync tick runs twice
- **THEN** after the first tick u1's connection status is `error`, nothing is enqueued and no cursor is written for u1 or u2, and u3's message is enqueued and its cursor advanced; the second tick does not list u1 and still tries u2

### Requirement: CAP-28 The tick finds every connected account across workspaces and isolates failures
`runSyncTick` SHALL list targets through `listSyncTargets` (identifiers of active Google connections only, never the token) and sync each inside its own workspace and user context, with RLS on `mailbox_connections` still forced. One account's failure MUST NOT stop the others, and a cursor MUST advance only when its account's sync succeeds.

#### Scenario: CAP-28 a tick syncs accounts in two workspaces and isolates one failure
- **GIVEN** workspace A with a connected account whose Gmail API returns an error and workspace B with a connected account whose Gmail API returns one new message, connected as `mycrm_app`
- **WHEN** `runSyncTick` runs
- **THEN** `listSyncTargets` returned both accounts with only workspace id, user id and account email; B's message is enqueued with workspace B and B's cursor advanced; A's cursor is unchanged; the tick completes without throwing; and a direct select on `mailbox_connections` as `mycrm_app` with no workspace set still returns 0 rows
