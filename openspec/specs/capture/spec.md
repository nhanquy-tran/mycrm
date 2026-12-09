# capture Specification

## Purpose
Capture holds every incoming mail item in a per-workspace queue until its sender check and thread check both pass, so a classifier that fails or refuses a message never lets it reach records.

## Requirements

### Requirement: CAP-01 The capture queue is tenant data under forced RLS
The `capture_items` table SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace. A row from another workspace MUST be invisible and unchangeable, and with no workspace set nothing MUST be visible.

#### Scenario: CAP-01 another workspace and no workspace see nothing
- **GIVEN** held items for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects all rows, updates B's item status to `released` and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its own rows, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: CAP-02 A captured mail enters the queue held
`insertHeldItem` SHALL store a mail item as `held` with no verdicts and a `received_at`, keyed by workspace and provider message id, and MUST set `workspace_id` from the workspace context, never from caller input.

#### Scenario: CAP-02 an inserted item is held with no verdicts
- **GIVEN** workspace A and a mail item with source id `m1`, sender `sender@x.test`, a subject and a snippet
- **WHEN** `insertHeldItem` runs for workspace A as `mycrm_app`
- **THEN** one row exists with status `held`, `sender_verdict` and `thread_verdict` null, `received_at` set, and `workspace_id` equal to A's id

### Requirement: CAP-03 The two checks are declared as router tasks
The capture capability SHALL declare `check-sender` and `check-thread` through the AI router, each tier `small`, non-essential, autonomy `read`, with output `{ "verdict": "allow" | "hold" }`, and MUST NOT import a model SDK outside `packages/ai`.

#### Scenario: CAP-03 the tasks accept allow and hold and reject any other verdict
- **GIVEN** the capture tasks registered through the router
- **WHEN** their output validators check `{ verdict: "allow" }`, `{ verdict: "hold" }` and `{ verdict: "maybe" }`
- **THEN** the first two pass and the third fails, and the registered names and tiers are `check-sender` and `check-thread` with tier `small`

### Requirement: CAP-04 An item is released only when both checks pass
`processHeldItem` SHALL run `check-sender`, `check-thread` and `classify-mail` for a held item and set its status to `released` with a `released_at`, both verdicts `allow` and `kind` `business` only when both checks return `allow` and `classify-mail` returns `business`. The database MUST reject a `released` row whose `kind` is not `business`.

#### Scenario: CAP-04 both checks allow releases the item
- **GIVEN** a held item in workspace A and a router whose `check-sender` and `check-thread` return `allow` and whose `classify-mail` returns `business`
- **WHEN** `processHeldItem` runs for the item
- **THEN** the row has status `released`, `released_at` set, `sender_verdict` and `thread_verdict` both `allow`, `kind` `business`, and the provider received the sender call, then the thread call, then the classify call in order; and an update setting another held item to `released` with `kind` null fails with SQLSTATE `23514`

### Requirement: CAP-05 A check that says hold keeps the item held
When either check returns verdict `hold`, `processHeldItem` SHALL leave the item `held`, record which check held it, and MUST NOT run the remaining check.

#### Scenario: CAP-05 a hold verdict from either check keeps it held
- **GIVEN** two held items; for the first `check-sender` returns `hold`, and for the second `check-sender` returns `allow` and `check-thread` returns `hold`
- **WHEN** `processHeldItem` runs for each
- **THEN** the first stays `held` with `held_reason` `sender` and the provider received no thread call for it; the second stays `held` with `held_reason` `thread`; neither row has a `released_at`

### Requirement: CAP-06 A classifier failure keeps the item held
If either check fails for any reason other than a verdict (including `input_invalid`), `processHeldItem` SHALL leave the item `held` with the reason recorded and MUST NOT release it.

#### Scenario: CAP-06 an outage, invalid output and cap denial all stay held
- **GIVEN** three held items and a router scripted to return `provider_error` for the first, `invalid_output` for the second and `cap_reached` for the third
- **WHEN** `processHeldItem` runs for each
- **THEN** all three stay `held` with `held_reason` equal to the error, none has a `released_at`, and no item reaches status `released`

### Requirement: CAP-07 A held item can be retried later
A held item whose `kind` is null SHALL stay eligible for `processHeldItem` and MUST be releasable on a later run when both checks return `allow` and `classify-mail` returns `business`, without creating a second queue row and without keeping a stale `held_reason`.

#### Scenario: CAP-07 an item held by an outage is released when the provider recovers
- **GIVEN** an item held by a `provider_error`, then a router that returns `allow` for both checks and `business` for `classify-mail`
- **WHEN** `processHeldItem` runs again for the item
- **THEN** the item becomes `released` with both verdicts `allow`, `kind` `business` and no `held_reason`, and there is still exactly one row for the source id

### Requirement: CAP-08 One queue item per provider message id
The database SHALL allow at most one `capture_items` row per `(workspace_id, source_id)`, so the same mail is never queued twice. `insertHeldItem` for a source already queued MUST NOT throw and MUST leave the existing row unchanged.

#### Scenario: CAP-08 two concurrent inserts for the same source keep one row
- **GIVEN** no item for source id `m1` in workspace A
- **WHEN** two transactions insert `(A, m1)` concurrently
- **THEN** exactly one commits and the other fails on the unique constraint, leaving one row; and after `processHeldItem` releases it, a further `insertHeldItem` for `(A, m1)` returns without error and the row is still `released` with its verdicts unchanged

### Requirement: CAP-09 A mail with no subject or snippet can still be released
`processHeldItem` SHALL pass an empty string to `check-thread` and `classify-mail` for a null `subject` or `snippet`, and both input validators MUST accept empty strings, so a mail without a subject or snippet is classified rather than held forever.

#### Scenario: CAP-09 a held item with null subject and snippet is released when both checks allow
- **GIVEN** a held item in workspace A with `subject` and `snippet` both null, and a router whose `check-sender` and `check-thread` both return `allow` and whose `classify-mail` returns `business`
- **WHEN** `processHeldItem` runs for the item
- **THEN** the thread call and the classify call both received `subject` `""` and `snippet` `""`, and the row has status `released` with both verdicts `allow`, `kind` `business` and no `held_reason`

### Requirement: CAP-30 The mail classifier is a router task
The capture capability SHALL declare `classify-mail` through the AI router as a `small`, non-essential, `read`-autonomy task over data classes `mail_metadata` and `mail_body`, with input `{ sender, subject, snippet }` (strings, empty allowed) and output `{ kind: "personal" | "internal" | "business" }`.

#### Scenario: CAP-30 the task accepts the three kinds and rejects others
- **GIVEN** the capture task registered through the router
- **WHEN** its output validator checks `{ "kind": "personal" }`, `{ "kind": "internal" }`, `{ "kind": "business" }` and `{ "kind": "spam" }`
- **THEN** the first three pass and the fourth fails, and the registered name, tier and autonomy are `classify-mail`, `small` and `read`

### Requirement: CAP-31 A classified kind is stored and tenant-scoped
`capture_items` SHALL gain a nullable `kind` column whose value is `personal`, `internal` or `business`, set by the store when the classifier runs and enforced by a check constraint. The column MUST be readable and writable only within the item's workspace under the existing row-level security.

#### Scenario: CAP-31 another workspace cannot see or change kind
- **GIVEN** an item in workspace A classified `personal`, connected as `mycrm_app`
- **WHEN** acting as A it selects the row, acting as B it selects A's row and updates its `kind` to `business`, and with no workspace set it selects all rows
- **THEN** A sees `kind` `personal`; B sees nothing and its update changes 0 rows; and the unset selection returns 0 rows

### Requirement: CAP-32 Personal and internal mail never reaches records
When the classifier returns `personal` or `internal` after both checks pass, `processHeldItem` SHALL set `kind` to that value and leave the item `held` with no `released_at`, so it is never released into records.

#### Scenario: CAP-32 personal and internal mail never releases
- **GIVEN** two held items whose `check-sender` and `check-thread` return `allow`; `classify-mail` returns `personal` for the first and `internal` for the second
- **WHEN** `processHeldItem` runs for each
- **THEN** both stay `held` with `kind` `personal` and `internal`, neither has a `released_at`, and no item reaches status `released`

### Requirement: CAP-33 A classifier failure fails closed
If `classify-mail` fails for any reason other than a verdict, `processHeldItem` SHALL leave the item `held` with `kind` null and the error recorded in `held_reason`, and MUST NOT release it.

#### Scenario: CAP-33 a classifier outage, invalid output and cap denial stay held
- **GIVEN** three held items whose checks return `allow`, and a router scripted to return `provider_error`, `invalid_output` and `cap_reached` for `classify-mail`
- **WHEN** `processHeldItem` runs for each
- **THEN** all three stay `held` with `kind` null and `held_reason` equal to the error, and none has a `released_at`

### Requirement: CAP-34 A terminal item is not reclassified
A held item whose `kind` is `personal` or `internal` SHALL be skipped by `processHeldItem`: the classifier MUST NOT run again and the item MUST stay `held` with its `kind` unchanged.

#### Scenario: CAP-34 a terminal item is not reclassified
- **GIVEN** a held item in workspace A with `kind` `personal`, and a router whose `classify-mail` would return `business`
- **WHEN** `processHeldItem` runs again for the item
- **THEN** the item stays `held` with `kind` `personal`, the provider received no `classify-mail` call for it, and it has no `released_at`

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
