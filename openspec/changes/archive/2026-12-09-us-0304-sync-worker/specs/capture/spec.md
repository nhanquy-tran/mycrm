## Purpose

Capture holds every incoming mail item in a per-workspace queue until its sender and thread checks pass, and continuously pulls new mail and calendar events from each connected mailbox into the queue and the calendar store, so records stay current without effort.

## ADDED Requirements

### Requirement: CAP-20 Sync state and calendar events are tenant data under forced RLS
The `capture_sync_state` and `capture_calendar_events` tables SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace. A row from another workspace MUST be invisible and unchangeable, and with no workspace set nothing MUST be visible.

#### Scenario: CAP-20 another workspace and no workspace see no sync state or calendar events
- **GIVEN** cursor rows and calendar events for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A, for each table it selects all rows, updates B's row (cursor, event summary) and inserts a row with B's id, and then with no workspace set it selects all rows of both tables
- **THEN** A sees only its own rows in each table, both updates change 0 rows, both inserts fail with SQLSTATE `42501`, and the unset selections return 0 rows

### Requirement: CAP-22 A first mail sync records a starting point and enqueues nothing
`syncGmail` SHALL, for an account with no stored cursor, read the mailbox's current history id from the Gmail profile and store it as the cursor without listing or enqueuing any message; earlier mail is the backfill's job (US-0202).

#### Scenario: CAP-22 a first sync with no cursor stores the current history id and enqueues nothing
- **GIVEN** workspace A with a connected Google account and no cursor, and a stub Gmail API whose profile reports history id H1 and whose mailbox holds messages m1 and m2
- **WHEN** `syncGmail` runs for the account
- **THEN** no message list or history request was made, `capture_items` has no row for the account, and `capture_sync_state` has one row for the account with channel `gmail` and cursor H1

### Requirement: CAP-23 A mail sync with a cursor is incremental
`syncGmail` SHALL, for an account with a stored cursor, fetch only the changes after that history id, enqueue each new message through the capture queue's `insertHeldItem` with source id `<account_email>:<message id>`, sender, subject and snippet, and MUST advance the cursor to the new latest history id only after enqueuing.

#### Scenario: CAP-23 a sync with a cursor enqueues only the changes after it
- **GIVEN** workspace A with cursor H1 stored and a stub Gmail API returning one new message m3 since H1 with latest history id H2
- **WHEN** `syncGmail` runs for the account
- **THEN** the stub's history request used start history id H1, one held row exists for m3 with its sender, subject and snippet, and the cursor is now H2

### Requirement: CAP-24 A failed or expired mail fetch neither loses nor loops
When the fetch fails, `syncGmail` SHALL leave the cursor unchanged and MUST NOT enqueue anything, so a later run re-fetches and the queue keeps one row per message. On a history 404 (expired id), it SHALL read the profile's history id first, enqueue only mail received after the cursor's last update minus one hour, store that id, and MUST NOT request the expired id again.

#### Scenario: CAP-24 a failed fetch keeps the cursor and the next run resumes without duplicates
- **GIVEN** workspace A with cursor H1 and a stub Gmail API that returns a provider error on the first call and then returns message m3 since H1 with history id H2
- **WHEN** `syncGmail` runs twice for the account
- **THEN** after the first run the cursor is still H1 and no new row was enqueued, and after the second run m3 is enqueued exactly once and the cursor is H2

#### Scenario: CAP-24 an expired history id falls back to a bounded catch-up once
- **GIVEN** workspace A with cursor H0 last updated at time T and m1 already queued, and a stub Gmail API whose history request for H0 returns 404, whose profile reports H5, and whose listing returns m1 and m4
- **WHEN** `syncGmail` runs twice for the account
- **THEN** the profile was read before the listing, the listing was bounded to mail after T minus one hour, the history request for H0 was made exactly once, m1 still has one row, m4 is enqueued once, the cursor is H5, and the second run requests history from H5

### Requirement: CAP-25 Calendar events sync incrementally and store before advancing
`syncCalendar` SHALL fetch calendar changes through the provider's sync token, store each event (upsert by source id) and MUST advance the sync token only after the events are stored. A sync with no token (first sync, or after 410 Gone clears the token) SHALL list events with `timeMin` set to the start of that run and store the returned token. A failed fetch MUST leave the sync token unchanged, and a 410 MUST trigger exactly one full sync in the same run.

#### Scenario: CAP-25 the calendar channel stores events then advances its sync token
- **GIVEN** workspace A with a connected Google account and no calendar cursor, and a stub Calendar API returning events e1 and e2 with sync token T1, and on a second call with token T1 returning an updated e2 with sync token T2
- **WHEN** `syncCalendar` runs twice for the account
- **THEN** the first request carried `timeMin` equal to the run's start; after the first run `capture_calendar_events` has rows for e1 and e2 and the cursor is T1; after the second run the e2 row is updated, no second row for e2 exists, and the cursor is T2

#### Scenario: CAP-25 a failed calendar fetch keeps the token and a 410 Gone triggers one resync
- **GIVEN** workspace A with calendar cursor T1 and a stored event e1, and a stub Calendar API that first returns a provider error, then answers 410 for T1, and whose listing returns an updated e1 and a new e3 with sync token T9
- **WHEN** `syncCalendar` runs twice for the account
- **THEN** after the first run the cursor is still T1 and no event row changed; in the second run the request with T1 was made exactly once, the listing carried `timeMin`, e1 has one updated row, e3 is stored, and the cursor is T9

### Requirement: CAP-21 Cancelled and all-day calendar events never block the sync token
`syncCalendar` SHALL store a cancelled event (Google `status: cancelled`, id only) as a tombstone row with status `cancelled` and null summary and times, and an all-day event (a `date` instead of `dateTime`) with `all_day` true and its times at 00:00 UTC of the start and end dates. Neither MUST fail the upsert or keep the sync token from advancing.

#### Scenario: CAP-21 a cancelled event becomes a tombstone and an all-day event is normalised
- **GIVEN** workspace A with calendar cursor T1 and a stored confirmed event e1 with a summary, and a stub Calendar API returning for T1 a cancelled e1 (id only) and an all-day e4 from 2026-12-10 to 2026-12-11 with sync token T2
- **WHEN** `syncCalendar` runs for the account
- **THEN** e1 has one row with status `cancelled` and null summary, `starts_at` and `ends_at`; e4 has one confirmed row with `all_day` true, `starts_at` 2026-12-10T00:00Z and `ends_at` 2026-12-11T00:00Z; and the cursor is T2

### Requirement: CAP-26 One calendar event row per event id per workspace
The database SHALL allow at most one `capture_calendar_events` row per `(workspace_id, account_email, source_id)`, so re-syncing the same event never duplicates it, including two concurrent syncs.

#### Scenario: CAP-26 two concurrent syncs of the same event keep one row
- **GIVEN** no event row for source id e1 in workspace A
- **WHEN** two transactions upsert `(A, account, e1)` concurrently
- **THEN** exactly one row for e1 remains and the second upsert updates it without error

### Requirement: CAP-27 An account whose token cannot be read or refreshed is skipped
When the refresh token for an account cannot be decrypted (the connections capability's `readRefreshToken` throws and marks the connection `error`) or cannot be exchanged for an access token, the sync SHALL skip that account without enqueuing or advancing its cursor, and MUST NOT stop the sync of other accounts. A connection marked `error` MUST NOT be listed as a sync target until it is reconnected.

#### Scenario: CAP-27 accounts whose token cannot be decrypted or refreshed are skipped and the others still sync
- **GIVEN** workspace A with three connected users: u1 whose stored token cannot be decrypted, u2 whose token exchange fails, and u3 whose exchange succeeds and whose Gmail returns one new message since its cursor
- **WHEN** the sync tick runs twice
- **THEN** after the first tick u1's connection status is `error`, nothing is enqueued and no cursor is written for u1 or u2, and u3's message is enqueued and its cursor advanced; the second tick does not list u1 and still tries u2

### Requirement: CAP-28 The tick finds every connected account across workspaces and isolates failures
`runSyncTick` SHALL list targets through `listSyncTargets` (identifiers of active Google connections only, never the token) and sync each inside its own workspace and user context, with RLS on `mailbox_connections` still forced. One account's failure MUST NOT stop the others, and a cursor MUST advance only when its account's sync succeeds.

#### Scenario: CAP-28 a tick syncs accounts in two workspaces and isolates one failure
- **GIVEN** workspace A with a connected account whose Gmail API returns an error and workspace B with a connected account whose Gmail API returns one new message since its cursor, connected as `mycrm_app`
- **WHEN** `runSyncTick` runs
- **THEN** `listSyncTargets` returned both accounts with only workspace id, user id and account email; B's message is enqueued with workspace B and B's cursor advanced; A's cursor is unchanged; the tick completes without throwing; and a direct select on `mailbox_connections` as `mycrm_app` with no workspace set still returns 0 rows

### Requirement: CAP-29 The worker validates its sync configuration at startup
`loadWorkerConfig` SHALL require `DATABASE_URL` and a `TOKEN_ENCRYPTION_KEY` that is base64 of exactly 32 bytes, and the worker MUST refuse to start otherwise. When `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` is empty, the worker SHALL start with the sync job disabled and log that once, since no Google connection can exist without them.

#### Scenario: CAP-29 a bad key stops the worker and missing Google credentials disable only the sync
- **GIVEN** environments with (a) no `TOKEN_ENCRYPTION_KEY`, (b) a key of 16 bytes, (c) a valid key and empty Google credentials, and (d) a valid key and both Google credentials
- **WHEN** `loadWorkerConfig` reads each environment
- **THEN** (a) and (b) throw naming `TOKEN_ENCRYPTION_KEY`, (c) returns a config with the sync disabled, and (d) returns a config with the sync enabled and the Google client set
