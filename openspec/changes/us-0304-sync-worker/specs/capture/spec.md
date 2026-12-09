## Purpose

Capture holds every incoming mail item in a per-workspace queue until its sender and thread checks pass, and continuously pulls new mail and calendar events from each connected mailbox into the queue and the calendar store, so records stay current without effort.

## ADDED Requirements

### Requirement: CAP-10 Sync state is tenant data under forced RLS
The `capture_sync_state` table SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace. A row from another workspace MUST be invisible and unchangeable, and with no workspace set nothing MUST be visible.

#### Scenario: CAP-10 another workspace and no workspace see no sync state
- **GIVEN** cursor rows for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects all rows, updates B's cursor and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its own rows, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: CAP-11 Calendar events are tenant data under forced RLS
The `capture_calendar_events` table SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace, with the same isolation as `capture_sync_state`.

#### Scenario: CAP-11 another workspace and no workspace see no calendar events
- **GIVEN** calendar events for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects all rows, updates B's event summary and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its own rows, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: CAP-12 A first mail sync enqueues new mail and then persists the cursor
`syncGmail` SHALL, for an account with no stored cursor, fetch the mailbox and enqueue each message through the capture queue's `insertHeldItem` with its provider message id, sender, subject and snippet, and MUST store the latest history id as the cursor only after the messages are enqueued.

#### Scenario: CAP-12 a first sync with no cursor enqueues all new mail and stores the history id
- **GIVEN** workspace A with a connected Google account and no cursor, and a stub Gmail API returning two messages m1 and m2 with latest history id H1
- **WHEN** `syncGmail` runs for the account
- **THEN** `capture_items` has two held rows for m1 and m2 with their sender, subject and snippet, and `capture_sync_state` has one row for the account with channel `gmail` and cursor H1

### Requirement: CAP-13 A mail sync with a cursor is incremental
`syncGmail` SHALL, for an account with a stored cursor, fetch only the changes after that history id and MUST advance the cursor to the new latest history id after enqueuing the new messages.

#### Scenario: CAP-13 a sync with a cursor fetches only the changes after it
- **GIVEN** workspace A with cursor H1 stored and a stub Gmail API returning one new message m3 since H1 with latest history id H2
- **WHEN** `syncGmail` runs for the account
- **THEN** the stub's history request used start history id H1, only m3 is enqueued (m1 and m2 unchanged), and the cursor is now H2

### Requirement: CAP-14 A failed fetch keeps the cursor so nothing is lost or duplicated
When the provider fetch fails, `syncGmail` SHALL leave the cursor unchanged and MUST NOT enqueue any message, so a later run re-fetches the same changes; the queue's uniqueness MUST then keep one row per message.

#### Scenario: CAP-14 a failed fetch keeps the cursor and the next run resumes without duplicates
- **GIVEN** workspace A with cursor H1 and a stub Gmail API that returns a provider error on the first call and then returns message m3 since H1 with history id H2
- **WHEN** `syncGmail` runs twice for the account
- **THEN** after the first run the cursor is still H1 and no new row was enqueued, and after the second run m3 is enqueued exactly once and the cursor is H2

### Requirement: CAP-15 Calendar events sync incrementally and store before advancing
`syncCalendar` SHALL fetch calendar changes through the provider's sync token, store each event (upsert by source id) and MUST advance the sync token only after the events are stored; a later run with the stored token SHALL update only the events that changed.

#### Scenario: CAP-15 the calendar channel stores events then advances its sync token
- **GIVEN** workspace A with a connected Google account and no calendar cursor, and a stub Calendar API returning events e1 and e2 with sync token T1, and on a second call with token T1 returning an updated e2 with sync token T2
- **WHEN** `syncCalendar` runs twice for the account
- **THEN** after the first run `capture_calendar_events` has rows for e1 and e2 and the cursor is T1; after the second run the e2 row is updated, no second row for e2 exists, and the cursor is T2

#### Scenario: CAP-15 a failed calendar fetch keeps the sync token
- **GIVEN** workspace A with calendar cursor T1 and a stub Calendar API returning a provider error
- **WHEN** `syncCalendar` runs for the account
- **THEN** the cursor is still T1 and no new event row is stored

### Requirement: CAP-16 One calendar event row per event id per workspace
The database SHALL allow at most one `capture_calendar_events` row per `(workspace_id, account_email, source_id)`, so re-syncing the same event never duplicates it, including two concurrent syncs.

#### Scenario: CAP-16 two concurrent syncs of the same event keep one row
- **GIVEN** no event row for source id e1 in workspace A
- **WHEN** two transactions upsert `(A, account, e1)` concurrently
- **THEN** exactly one row for e1 remains and the second upsert updates it without error

### Requirement: CAP-17 An account whose token cannot be refreshed is skipped
When the refresh token for an account cannot be exchanged for an access token, the sync SHALL skip that account without enqueuing or advancing its cursor, and MUST NOT stop the sync of other accounts.

#### Scenario: CAP-17 an account whose token cannot be refreshed is skipped and the others still sync
- **GIVEN** workspace A with two connected accounts, the first's token exchange failing and the second's succeeding
- **WHEN** the sync runs for both accounts
- **THEN** no item is enqueued for the first account and its cursor is unchanged, and the second account's mail is enqueued and its cursor advanced

### Requirement: CAP-18 The sync covers every connected account and isolates failures
The sync SHALL run for every connected account on each tick, and a failure in one account MUST NOT stop the others; each account's cursor MUST advance only when that account's sync succeeds.

#### Scenario: CAP-18 a tick syncs every connected account and isolates one failure
- **GIVEN** workspace A with two connected accounts, the first's Gmail API returning an error and the second returning one new message
- **WHEN** the sync tick runs
- **THEN** the second account's message is enqueued and its cursor advanced, the first account's cursor is unchanged, and the tick completes without throwing
