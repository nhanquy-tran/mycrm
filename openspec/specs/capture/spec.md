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

### Requirement: CAP-60 Held workspaces are listed by id only
`list_held_workspaces()` SHALL return the id of each workspace that has at least one retryable item (status `held`, `kind` null, and `held_reason` null or any value other than the final verdicts `sender`, `thread` and `input_invalid`), once each, and nothing else. It MUST be executable by `mycrm_app` and not by `public`.

#### Scenario: CAP-60 only workspaces with unclassified held items are returned as ids
- **GIVEN** workspace A with a held unclassified item, B with two, C with only a released item and a held item of kind `personal`, and D with only an item held with `held_reason` `sender`
- **WHEN** `listHeldWorkspaces` runs as `mycrm_app` with no workspace set
- **THEN** it returns exactly the ids of A and B, once each, and a role other than `mycrm_app` has no execute right on the function

### Requirement: CAP-61 A workspace's held items are listed oldest first, within a limit
`listHeldSourceIds` SHALL return, inside the given workspace's context, the source ids of retryable items, oldest `received_at` first, at most the limit. A retryable item has status `held`, `kind` null, and `held_reason` null or an outage reason (`provider_error`, `invalid_output`, `cap_reached` or any other router error). Items held with the final verdicts `sender`, `thread` or `input_invalid` MUST NOT be listed, so they never fill a batch.

#### Scenario: CAP-61 the list is scoped, ordered and limited
- **GIVEN** workspace A with three held unclassified items received at different times, a released item and a `personal` item, and workspace B with a held item
- **WHEN** `listHeldSourceIds` runs for A with limit 2
- **THEN** it returns the two oldest unclassified source ids in order, and none of B's, the released item's or the `personal` item's

#### Scenario: CAP-61 items held by a final verdict are not listed
- **GIVEN** workspace A with, oldest first, an item held with `held_reason` `sender`, one with `thread`, one with `input_invalid`, one with `provider_error`, one with `cap_reached` and one never processed (`held_reason` null)
- **WHEN** `listHeldSourceIds` runs for A with limit 50
- **THEN** it returns exactly the `provider_error`, `cap_reached` and never-processed source ids, in that order

### Requirement: CAP-62 The release tick processes every held item through the classifier
`runReleaseTick` SHALL, for each held workspace, call `processHeldItem` on the capture store it is given for each listed item, and MUST NOT build a store of its own, so business mail is released and personal or internal mail stays held with its kind.

#### Scenario: CAP-62 business is released and personal stays held across workspaces
- **GIVEN** held items: A has a business mail and a personal mail, B has a business mail, and a capture store built over a router whose checks allow and whose `classify-mail` answers by item
- **WHEN** `runReleaseTick` runs
- **THEN** both business items are `released` with `released_at` set, A's personal item is `held` with `kind` `personal` and no `released_at`, and each item was processed in its own workspace

### Requirement: CAP-63 One failure does not stop the tick
`runReleaseTick` SHALL isolate each item and each workspace: a throw from `processHeldItem` or `listHeldSourceIds` MUST NOT prevent other items and workspaces from being processed, and the tick MUST NOT throw.

#### Scenario: CAP-63 a throwing item and a failing workspace do not stop the rest
- **GIVEN** workspaces A (items a1 then a2), B (item b1) and C (item c1), where `processHeldItem` throws for a1 and `listHeldSourceIds` throws for B
- **WHEN** `runReleaseTick` runs
- **THEN** it resolves, `processHeldItem` was called for a1, a2 and c1, and the two errors were reported once each

### Requirement: CAP-64 A router outage keeps mail held and a later tick releases it
When the router fails (`provider_error`, `invalid_output`, `cap_reached`), `runReleaseTick` SHALL leave the items `held` and MUST NOT throw; a later tick with a working router SHALL release them.

#### Scenario: CAP-64 an outage leaves items held and recovery releases them
- **GIVEN** two held items and a capture store over a router that answers `provider_error`
- **WHEN** `runReleaseTick` runs, then runs again with a store over a router that allows both checks and classifies `business`
- **THEN** after the first run both are `held` with `held_reason` `provider_error` and no `released_at`, and after the second both are `released` with no `held_reason`

### Requirement: CAP-65 A failing workspace list does nothing
If `list_held_workspaces()` fails, `runReleaseTick` SHALL resolve without calling `processHeldItem` and report the error.

#### Scenario: CAP-65 a database failure on the list changes nothing
- **GIVEN** a pool whose `list_held_workspaces()` call rejects
- **WHEN** `runReleaseTick` runs
- **THEN** it resolves, `processHeldItem` was never called, and one error was reported

### Requirement: CAP-66 A tick processes a bounded batch per workspace
`runReleaseTick` SHALL process at most 50 retryable items per workspace per run, oldest first; the rest MUST stay held and unclassified for the next run, and items held by a final verdict MUST NOT take a place in the batch.

#### Scenario: CAP-66 sixty held items take two ticks
- **GIVEN** 60 held unclassified items in workspace A, 50 older items held with `held_reason` `sender`, and a capture store over a router that allows both checks and classifies `business`
- **WHEN** `runReleaseTick` runs twice
- **THEN** after the first run the 50 oldest are `released` and 10 are `held`, and after the second all 60 are `released`, and no model call was made for a `sender`-held item

### Requirement: CAP-67 The worker releases after each sync and never overlaps
The worker tick SHALL run the sync, then the release step, in that order; a failing sync MUST NOT skip the release; a tick that starts while the previous one is still running MUST be skipped.

#### Scenario: CAP-67 release follows a failing sync and an overlapping tick is skipped
- **GIVEN** a sync job that rejects and a release job, run through the worker tick, and a first tick that has not finished
- **WHEN** the tick runs, and the interval fires again before it ends
- **THEN** the release job ran once after the sync job rejected, and the second tick started neither job

### Requirement: CAP-68 With no provider configured the release fails closed
`createCaptureRouter` SHALL build the platform router; with no `ANTHROPIC_API_KEY` and no workspace AI setting, items MUST stay held with the reason recorded, and no request leaves the process.

#### Scenario: CAP-68 no key and no setting leaves items held and makes no request
- **GIVEN** a held item, an environment without `ANTHROPIC_API_KEY`, no workspace setting and a recording `fetch`
- **WHEN** `runReleaseTick` runs with a capture store built over `createCaptureRouter`
- **THEN** the item is `held` with `held_reason` set and no `released_at`, and `fetch` was never called

### Requirement: CAP-69 Reported errors carry no mail text
Errors the release step reports SHALL name the item's workspace id and source id and the error code, and MUST NOT contain the item's sender, subject or snippet.

#### Scenario: CAP-69 a reported error has no mail text
- **GIVEN** a held item with sender `secret@x.test`, subject `Secret subject`, snippet `Secret snippet`, and `processHeldItem` throwing an error whose message includes the subject
- **WHEN** `runReleaseTick` reports the error
- **THEN** the reported text contains the workspace id and source id and contains none of the sender, subject or snippet

### Requirement: CAP-40 Sync data is deletable only inside its workspace, and only held mail
`mycrm_app` SHALL be able to delete `capture_sync_state` and `capture_calendar_events` rows and `capture_items` rows with `status = 'held'` of the current workspace. A row of another workspace, a released `capture_items` row, and every row with no workspace set MUST NOT be deletable.

#### Scenario: CAP-40 another workspace, no workspace and released mail cannot be deleted
- **GIVEN** a cursor, a calendar event, a held item and a released item in workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it deletes all rows of each table, and then with no workspace set it deletes all rows of each table
- **THEN** A's cursor, event and held item are gone, A's released item and all of B's rows remain, and the unset deletes remove 0 rows

### Requirement: CAP-41 Disconnecting purges that account's sync state, calendar events and held mail
Disconnecting a Google mailbox SHALL, in the transaction that deletes the connection, delete that account's `capture_sync_state` and `capture_calendar_events` rows and held `capture_items` (source id prefix `<account_email>:`) in the workspace; released items and other accounts' or workspaces' rows MUST remain. Sync writes MUST take the purge's per-mailbox lock and write nothing once no connection uses the email.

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

### Requirement: CAP-10 The exclusion table is tenant data under forced RLS
The `capture_exclusions` table SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace. A row from another workspace MUST be invisible and unchangeable, and with no workspace set nothing MUST be visible.

#### Scenario: CAP-10 another workspace and no workspace see nothing
- **GIVEN** exclusion rules for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects all rows, deletes B's rule, inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its own rows, the delete changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: CAP-11 A rule is a domain, address or label, stored lowercased
A rule SHALL have kind `domain`, `address` or `label`, enforced by a check constraint, and `addExclusion` MUST store the value trimmed and lowercased.

#### Scenario: CAP-11 an invalid kind fails and the value is normalized
- **GIVEN** workspace A
- **WHEN** a row with kind `topic` is inserted, and `addExclusion` runs for kind `domain` and value `"  Example.COM  "`
- **THEN** the `topic` insert fails with a check violation, and the stored rule has kind `domain` and value `example.com`

### Requirement: CAP-12 One rule per kind and value
The database SHALL allow at most one rule per `(workspace_id, kind, value)`, enforced by a unique index, so two concurrent adds of the same rule end with one row.

#### Scenario: CAP-12 two concurrent adds of the same rule keep one row
- **GIVEN** no rule for kind `domain` and value `example.com` in workspace A
- **WHEN** two transactions insert that rule concurrently
- **THEN** exactly one commits and the other fails on the unique constraint, leaving one row

### Requirement: CAP-13 Members list the workspace's rules newest first
`GET /capture/exclusions` SHALL return the workspace's rules newest first. A viewer MAY read them, and rules from another workspace MUST NOT appear.

#### Scenario: CAP-13 a member lists only their workspace's rules
- **GIVEN** rules in workspaces A and B, and a member of A
- **WHEN** the member calls `GET /capture/exclusions`
- **THEN** the response is 200 with only A's rules, newest first, and no rule of B

### Requirement: CAP-14 Members add a rule
`POST /capture/exclusions` SHALL add a rule for the caller's workspace with the caller as actor and answer 201 with the rule. It MUST reject invalid input (an unknown kind, a value empty after trimming, longer than 254 characters, or not matching its kind) with 400 and a duplicate with 409, and a viewer MUST get 403.

#### Scenario: CAP-14 a member adds a rule and a viewer cannot
- **GIVEN** a member and a viewer of workspace A
- **WHEN** the member posts `{ kind: "domain", value: "Newsletters.Example.com" }` and the viewer posts `{ kind: "domain", value: "x.com" }`
- **THEN** the member gets 201 with a rule of kind `domain` and value `newsletters.example.com` and an id, that rule appears in a later list, and the viewer gets 403 with no row for `x.com`

#### Scenario: CAP-14 invalid and duplicate adds are rejected
- **GIVEN** a member of workspace A with an existing rule kind `domain` value `example.com`
- **WHEN** they post `{ kind: "topic", value: "x" }`, then `{ kind: "domain", value: "a@b.com" }`, then `{ kind: "address", value: "not-an-email" }`, then `{ kind: "label", value: "  " }`, then `{ kind: "label", value: <255 characters> }`, then `{ kind: "domain", value: "example.com" }` again
- **THEN** the first five answer 400 `{"error":"invalid_request"}` with no new row, and the duplicate answers 409 `{"error":"conflict"}` with still one row for that rule

### Requirement: CAP-15 Members remove a rule
`DELETE /capture/exclusions/:id` SHALL remove the workspace's rule and answer 204, and MUST answer 404 for a rule in another workspace or already removed. A viewer MUST get 403.

#### Scenario: CAP-15 a member removes an own rule, not another workspace's
- **GIVEN** a rule R in workspace A, a rule S in workspace B, and a member and viewer of A
- **WHEN** the member deletes R, then S's id, then R again, and the viewer deletes R
- **THEN** R's delete answers 204 and R is gone, S's delete answers 404 and S is unchanged, the repeat answers 404, and the viewer gets 403

### Requirement: CAP-16 Store failures fail closed
When the exclusion store fails, `GET`, `POST` and `DELETE /capture/exclusions` SHALL answer 503 `{"error":"unavailable"}` and MUST NOT add or remove a row.

#### Scenario: CAP-16 a store failure answers 503 and changes nothing
- **GIVEN** a member of workspace A and an exclusion store that throws
- **WHEN** the member calls `GET`, `POST` and `DELETE /capture/exclusions`
- **THEN** all three answer 503 with `{"error":"unavailable"}`, and no rule row was created or removed

### Requirement: CAP-17 The settings page lists and manages rules
The page at `/exclusions` SHALL list the workspace's rules and let members add and remove them. Viewers MUST see the rules read-only with a message that only members can change rules, and a failed action MUST show an error and keep the list.

#### Scenario: CAP-17 a member lists rules and adds and removes them on the page
- **GIVEN** a member on `/exclusions` with an API returning one rule and then a created rule
- **WHEN** the page loads, the member submits a new domain, and then clicks Remove on a rule
- **THEN** the rule is listed, the add call ran with the kind and value, the new rule appears, the Remove call ran with the rule's id, and the removed rule disappears

#### Scenario: CAP-17 a viewer sees rules read-only and a failure shows an error
- **GIVEN** a viewer on `/exclusions` with one rule, and separately a member whose add fails
- **WHEN** each renders
- **THEN** the viewer sees the rule, "Only members can manage exclusion rules." and no form, and the member sees an error with the list kept and no new rule added

### Requirement: REC-70 Calendar sync stores each event's attendee addresses
`syncCalendar` SHALL store for every confirmed event the attendee and organizer email addresses, trimmed, lowercased, de-duplicated and limited to 200, and MUST store an empty list when the payload has none, is malformed or the event is cancelled, without failing the upsert.

#### Scenario: REC-70 attendee and organizer addresses are stored normalised
- **GIVEN** a calendar page with an event whose attendees are ` Ann@Acme.test `, `ann@acme.test` and `bob@acme.test` and whose organizer is `carol@acme.test`
- **WHEN** the sync stores the page
- **THEN** the event's `attendees` hold exactly `ann@acme.test`, `bob@acme.test` and `carol@acme.test`
- Test: `apps/api/src/capabilities/capture/attendees.test.ts`

#### Scenario: REC-70 missing, malformed and cancelled events store an empty list
- **GIVEN** a page with an event without `attendees`, one whose `attendees` is a string, and a cancelled event
- **WHEN** the sync stores the page
- **THEN** all three rows exist with `attendees` empty and the sync token advances
- Test: `apps/api/src/capabilities/capture/attendees.test.ts`

### Requirement: REC-74 Meetings never cross workspaces
`listMeetings` SHALL return only confirmed events of the given workspace and none when no workspace is set.

#### Scenario: REC-74 another workspace's events are invisible
- **GIVEN** workspace B with an event whose attendee equals the email of a contact in workspace A
- **WHEN** `listMeetings` runs for A with that address, and with no workspace set
- **THEN** A's call returns no event and the unset call returns no rows
- Test: `apps/api/src/capabilities/capture/meetings.db.test.ts`

### Requirement: CAP-50 Resolution state is tenant data under forced RLS
`capture_items` SHALL carry `resolve_state` (`pending`, `resolved`, `failed`, `extraction_skipped` or `expired`, default `pending`), `resolve_error` and `resolve_claimed_at`, readable and writable only within the item's workspace.

#### Scenario: CAP-50 another workspace and no workspace cannot see or change resolution state
- **GIVEN** a released item in workspace A, connected as `mycrm_app`
- **WHEN** acting as B it selects A's row and updates its `resolve_state` to `resolved`, and with no workspace set it selects all rows
- **THEN** B sees nothing, its update changes 0 rows, and the unset selection returns 0 rows
- Test: `apps/api/src/capabilities/capture/resolve.db.test.ts`

### Requirement: CAP-51 A released item is resolved once by the worker
When `processHeldItem` releases an item, it SHALL call the injected resolver once with the item's workspace id and item id, and on success set `resolve_state` to `resolved`.

#### Scenario: CAP-51 a released item is resolved and marked resolved
- **GIVEN** a held item whose checks and classifier allow release, and a resolver that succeeds
- **WHEN** `processHeldItem` runs
- **THEN** the item is `released`, the resolver was called once with that workspace id and item id, and `resolve_state` is `resolved`

### Requirement: CAP-52 Transient errors are retried with backoff
A resolver error that both `isPermanent` and `isHeld` reject SHALL be retried in the same run, up to 3 attempts with the configured backoff between them.

#### Scenario: CAP-52 two transient failures then success
- **GIVEN** a released item and a resolver that throws a transient error twice and then succeeds, with backoff `[0, 0]`
- **WHEN** `resolveItem` runs
- **THEN** the resolver was called 3 times and `resolve_state` is `resolved`
- Test file: `apps/api/src/capabilities/capture/resolve.db.test.ts`

### Requirement: CAP-53 Exhausted retries leave the item pending
When all attempts fail transiently, `resolveItem` MUST leave `resolve_state` `pending`, set `resolve_error` to `retries_exhausted`, and MUST NOT mark it `failed`; `resolvePendingItems` SHALL retry it once its lease (5 minutes after `resolve_claimed_at`) has expired.

#### Scenario: CAP-53 a transient outage is retried by a later sweep
- **GIVEN** a released item whose resolver throws a transient error on every call
- **WHEN** `resolveItem` runs, then the sweep runs at once, then `resolve_claimed_at` is moved 6 minutes back and the resolver now succeeds and the sweep runs again
- **THEN** after the first run the state is `pending` with `resolve_error` `retries_exhausted`; the immediate sweep does not call the resolver; the later sweep sets `resolved`

### Requirement: CAP-54 Permanent errors are marked on the item
A resolver error that `isPermanent` accepts SHALL set `resolve_state` to `failed` and `resolve_error` to the error's class name, with no retry, and MUST NOT store the error message.

#### Scenario: CAP-54 a permanent error is marked failed once, without mail text
- **GIVEN** a released item whose resolver throws `InvalidAddressError` with a message containing `bad@@x.test`
- **WHEN** `resolveItem` runs and then the sweep runs
- **THEN** the resolver was called once, `resolve_state` is `failed`, `resolve_error` is `InvalidAddressError`, and no column other than `sender` contains `bad@@x.test`

### Requirement: CAP-55 An item is never resolved twice
`resolveItem` MUST claim an item with a guarded update before calling the resolver, so concurrent runs call it once and a `resolved` or `failed` item is never resolved again.

#### Scenario: CAP-55 concurrent runs and reruns call the resolver once
- **GIVEN** a released pending item and a resolver that waits until released
- **WHEN** two `resolveItem` calls start together and then, after completion, `resolveItem` and the sweep run again
- **THEN** the resolver was called exactly once in total and `resolve_state` is `resolved`

### Requirement: CAP-56 A resolver failure never undoes the release
A resolver error or a failed outcome write SHALL NOT change `status` or `released_at`, and MUST NOT reject `processHeldItem`.

#### Scenario: CAP-56 the item stays released when the resolver fails
- **GIVEN** a held item that will be released, and a resolver that throws a transient error
- **WHEN** `processHeldItem` runs
- **THEN** it resolves without error, the item is `released` with `released_at` set, and `resolve_state` is `pending`

### Requirement: CAP-57 Only released items are resolved
`resolveItem` MUST NOT call the resolver for an item whose `status` is `held`, including `personal` and `internal` items.

#### Scenario: CAP-57 held and classified items never reach the resolver
- **GIVEN** a held item, a held item with `kind` `personal`, and a resolver spy
- **WHEN** `resolveItem` and the sweep run for both
- **THEN** the resolver was never called and both rows keep `resolve_state` `pending`

### Requirement: CAP-58 The sweep is bounded and fair
`resolvePendingItems` SHALL process at most `limit` (capped at 50) released pending items whose claim is null or expired, ordered by `resolve_claimed_at` nulls first, then `received_at`, then `id`, and a failure on one item MUST NOT stop the others.

#### Scenario: CAP-58 the sweep takes unclaimed items first and continues past a failure
- **GIVEN** three released pending items, one previously claimed 6 minutes ago, and a resolver that throws a permanent error for the first item it sees
- **WHEN** `resolvePendingItems` runs with limit 3
- **THEN** the unclaimed items are tried before the expired one, all three are attempted, one is `failed` and two are `resolved`

### Requirement: CAP-59 Without a resolver the store behaves as before
When no resolver is configured, `processHeldItem` SHALL release exactly as before and leave `resolve_state` `pending`.

#### Scenario: CAP-59 a store without a resolver releases and leaves resolution pending
- **GIVEN** a store built without a resolver and an item whose checks allow release
- **WHEN** `processHeldItem` runs
- **THEN** the item is `released` and `resolve_state` is `pending`

### Requirement: DEC-26 A held resolution is attempted once per lease
A resolver error that `isHeld` accepts (and `isPermanent` rejects) SHALL end the attempt loop after that call with no backoff, leave `resolve_state` `pending`, set `resolve_error` to the error's class name without its message, and keep the claim, so `resolvePendingItems` MUST NOT call the resolver for that item again until its lease (5 minutes after `resolve_claimed_at`) has expired. The worker SHALL pass `isHeld` accepting `NotAdmittedError`.

#### Scenario: DEC-26 a refused item is attempted once per sweep, not three times
- **GIVEN** a released item, backoff `[60000, 60000]`, and a resolver that throws `NotAdmittedError` with a message containing `bad@x.test`
- **WHEN** `resolveItem` runs, then the sweep runs at once, then `resolve_claimed_at` is moved 6 minutes back, the resolver now succeeds and the sweep runs again
- **THEN** the first run returns without waiting for the backoff after one resolver call, the state is `pending` with `resolve_error` `NotAdmittedError` and no column contains `bad@x.test`; the immediate sweep does not call the resolver; the later sweep calls it once more and sets `resolved`
- Test file: `apps/api/src/capabilities/capture/resolve.db.test.ts`

### Requirement: CAP-73 A mailbox purge deletes the quotes taken from that mailbox's mail
`purgeMailboxData` SHALL, given `QuoteRemovers`, remove the quotes of every evidence row and proposal whose source is a mail item of the account (any status) on the caller's client before it deletes the held mail, and MUST leave values and other accounts' quotes unchanged. The removal SHALL run on the connection store's client and transaction both on disconnect and on reconnect with a different account (the old account is purged).

#### Scenario: CAP-73 a purge deletes the account's quotes and keeps the values
- **GIVEN** workspace A with released mail items of `a@x.test` and `b@x.test`, one field value with a quote from each stored under the item's `account:messageid` source id, and a pending proposal stored under the `a@x.test` item's uuid
- **WHEN** `purgeMailboxData` runs for `a@x.test` with the real removers
- **THEN** the `a@x.test` field value has quote null, `quote_removed_at` set and its value unchanged, the proposal is `rejected` with reason `source-removed`, and the `b@x.test` field value still has its quote (test: `apps/api/src/capabilities/capture/purge.db.test.ts`)

#### Scenario: CAP-73 reconnecting with another account deletes the old account's quotes
- **GIVEN** a Google connection for `a@x.test` with a field value quoting `a@x.test`'s mail, and the connection store wired with the real purge and removers
- **WHEN** the store upserts the same user's connection with account `c@x.test`, then again with `c@x.test`
- **THEN** after the first upsert the connection row holds `c@x.test` and the `a@x.test` field value has quote null, `quote_removed_at` set and its value unchanged, and the second upsert removes nothing more (test: `apps/api/src/capabilities/connections/connections.db.test.ts`)

### Requirement: CAP-74 A sender or domain exclusion deletes the quotes of the matching mail
`addExclusion` SHALL, for an `address` rule, remove the quotes of mail from that sender (case-insensitive, the address taken from a `Name <addr>` sender as in mail search) and, for a `domain` rule, from that domain and its subdomains, in the same transaction as the rule insert. A `label` rule MUST remove nothing, and a sender with no evidence MUST add the rule without error. The `POST /capture/exclusions` route built by the app SHALL use a store with the removers.

#### Scenario: CAP-74 address and domain rules remove only the matching quotes
- **GIVEN** quotes from mail by `Ann <ann@big.test>` (stored under the item's uuid), `bob@sub.big.test` (stored under its `account:messageid` source id) and `cy@other.test`, and a sender `dee@big.test` with no evidence
- **WHEN** an `address` rule for `Ann@Big.test` is added, then a `domain` rule for `big.test`, then a `label` rule for `news`, then an `address` rule for `dee@big.test`, and finally `POST /capture/exclusions` through `createApp` (default store, no override) adds an `address` rule for `cy@other.test`
- **THEN** after the first only Ann's quote is null, after the second Bob's is null too, Cy's quote and every value remain until the route call, the label rule changes no quote, the rule for Dee is stored without error, and the route answers 201 and Cy's quote is then null (test: `apps/api/src/capabilities/capture/exclusions.db.test.ts`)

### Requirement: CAP-75 A failed quote removal rolls back the purge or exclusion
If a remover fails, `purgeMailboxData` and `addExclusion` SHALL fail, the surrounding transaction MUST roll back so the quotes, held mail, cursors and exclusion rule are unchanged, `POST /capture/exclusions` MUST answer 503, and no mail text MAY be logged. Each removal function MUST raise SQLSTATE 42501 when its owner is neither superuser nor `bypassrls`, so the purge or exclusion fails instead of committing with the quotes left.

#### Scenario: CAP-75 a failing remover leaves everything in place and logs no mail text
- **GIVEN** a held mail item with its cursor, a field value with a quote, and a remover that throws an error containing the quote text
- **WHEN** `purgeMailboxData` runs in a transaction and `POST /capture/exclusions` adds a rule for the sender
- **THEN** the purge rejects and after rollback the quote, the held item and the cursor still exist, the route answers 503 and no rule is stored, and nothing written to the console contains the quote text (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.test.ts`)

#### Scenario: CAP-75 a function owner without bypassrls makes the purge and the exclusion fail
- **GIVEN** a held mail item of `a@x.test` with a field value and a pending proposal quoting it, and `evidence_remove_quotes`, then `decisions_remove_proposal_quotes`, owned by a role with neither superuser nor `bypassrls`
- **WHEN** `purgeMailboxData` with the real removers runs in a transaction, and an `address` rule for the sender is added
- **THEN** each fails with SQLSTATE `42501`, and after rollback the quotes, the pending proposal, the held item and its cursor still exist and no rule is stored (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`)
