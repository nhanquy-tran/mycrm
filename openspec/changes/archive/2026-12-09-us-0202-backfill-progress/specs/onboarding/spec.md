## ADDED Requirements

### Requirement: ONB-20 Backfill jobs are tenant and user data under forced RLS
The `onboarding_backfills` table SHALL carry `workspace_id` and `user_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace and user. A row of another workspace or another user MUST be invisible and unchangeable, with no workspace set nothing MUST be visible, and the access columns MUST NOT be updatable by `mycrm_app`.

#### Scenario: ONB-20 another workspace, another user and no workspace see no backfill
- **GIVEN** jobs for user U1 in workspace A, user U2 in workspace A, and user U3 in workspace B, connected as `mycrm_app`
- **WHEN** acting as U1 in A it selects all rows, updates U2's and U3's `processed`, inserts a row for B, and updates its own `workspace_id`, `user_id` and `connection_id`; then with no workspace set it selects all rows
- **THEN** U1 sees only its own job, both updates change 0 rows, the insert fails with SQLSTATE `42501`, the access-column updates fail with `42501`, and the unset selection returns 0 rows

### Requirement: ONB-21 Starting a backfill needs an active connection and creates one 90-day job
`POST /onboarding/backfill` SHALL, for a signed-in user with an active Google connection, create a job with `window_start` 90 days before now and status `running`, and answer 202 with the progress. Without a session it MUST answer 401, without an active connection 404 `not_connected`, and on a database failure 503.

#### Scenario: ONB-21 start creates a running job and refuses without a connection
- **GIVEN** user U1 with an active connection and user U2 with none, and a fixed clock
- **WHEN** U1 posts to `/onboarding/backfill`, U2 posts, a caller without a session posts, and then U1 posts with the database down
- **THEN** U1 gets 202 with status `running`, `processed` 0 and `percent` 0 and one row exists with `window_start` exactly 90 days before the clock; U2 gets 404 `not_connected` and has no row; the anonymous call gets 401; the last call gets 503 `unavailable`

### Requirement: ONB-22 Starting twice yields one job
A second or concurrent start for the same connection and account SHALL return the existing job and MUST NOT create a second row or reset its progress or `window_start`.

#### Scenario: ONB-22 two concurrent starts create one job and keep progress
- **GIVEN** a job with `processed` 40 and an active connection, and separately a user with no job
- **WHEN** the first user posts again, and the second user posts twice at the same time
- **THEN** the first response shows `processed` 40 with the original `window_start`, and exactly one row exists for the second user, both of its responses being 202 with the same job

### Requirement: ONB-23 The progress view reports status, percent and time remaining
`GET /onboarding/backfill` SHALL return the caller's job as `BackfillProgress`: `percent` 100 when done, otherwise processed over estimate (floor, at most 99, 0 without an estimate); `secondsRemaining` from elapsed time and rate, null when nothing is processed or done; `stalled` when running and last updated more than 10 minutes before the request clock. It MUST answer 401 without a session, 404 `no_backfill` without a job, 503 on a database failure.

#### Scenario: ONB-23 progress reports percent, remaining time and stalled
- **GIVEN** the request clock fixed at T = `2026-01-01T12:00:00Z` and jobs for four users: (1) running, `processed` 250, estimate 1000, `started_at` T-100 s, `updated_at` T; (2) running, `processed` 1200, estimate 1000, `started_at` T-1 h, `updated_at` T-11 min; (3) running, `processed` 10, estimate 100, `started_at` T-1 h, `updated_at` exactly T-10 min; (4) done, `processed` 80, `updated_at` T-1 day
- **WHEN** each user gets `/onboarding/backfill` at T
- **THEN** (1) shows `percent` 25, `secondsRemaining` 300 and `stalled` false; (2) shows `estimate` 1200, `percent` 99 and `stalled` true; (3) shows `stalled` false; (4) shows `percent` 100, `secondsRemaining` null and `stalled` false

#### Scenario: ONB-23 no job, no session and a database failure are refused
- **GIVEN** a user with an active connection but no job
- **WHEN** they get `/onboarding/backfill`, an anonymous caller gets it, and the user gets it with the database down
- **THEN** the answers are 404 `no_backfill`, 401 and 503 `unavailable`, and no body contains `page_token` or `window_start`

### Requirement: ONB-24 The tick reads only the 90-day window and enqueues each mail held
`runBackfillTick` SHALL, for each connected account with a running job, list Gmail messages with `after:` the job's `window_start`, 100 per page, enqueue each message held through the capture queue with source id `<account_email>:<message id>`, and then record the next page token and add the page's count to `processed` in one guarded update.

#### Scenario: ONB-24 a tick enqueues the window's pages and records progress
- **GIVEN** a running job and a fake Gmail returning two pages (100 then 30 messages, estimate 130), where the list requests are recorded
- **WHEN** the tick runs
- **THEN** every list request carries `q=after:<window start epoch>` and the stored page token, 130 held items exist with source ids `<account_email>:<id>`, `processed` is 130, `total_estimate` is 130, and the job is `done`

### Requirement: ONB-25 A failure resumes from the checkpoint without loss or duplicates
A page whose fetch or enqueue fails SHALL leave `page_token` and `processed` unchanged; the next tick MUST resume at that page, the queue MUST hold each message once, and a checkpoint update that finds the token already advanced MUST change nothing and not count again.

#### Scenario: ONB-25 a failed page is retried once and a racing checkpoint does not double count
- **GIVEN** a running job where the second page's `messages.get` fails on the first tick, and a second tick racing the same page
- **WHEN** the first tick runs, then two ticks run concurrently
- **THEN** after the first tick `page_token` is at page two and `processed` is the first page's count, afterwards every message is held exactly once, and `processed` equals the number of messages listed

### Requirement: ONB-26 The job finishes when the last page is stored
The job SHALL become `done` with `finished_at` set only when a page without a next token has been enqueued, and a mailbox with no mail in the window MUST finish at once with `processed` 0 and `percent` 100.

#### Scenario: ONB-26 an empty mailbox finishes immediately and done jobs are left alone
- **GIVEN** a running job whose first page is empty, and a done job
- **WHEN** the tick runs
- **THEN** the first job is `done` with `processed` 0, `finished_at` set and `percent` 100, and no list request was made for the done job

### Requirement: ONB-27 Provider and token failures fail closed and isolate accounts
A Gmail list or get failure, a malformed body, or a token read or exchange failure SHALL leave that job and the queue unchanged, and MUST NOT stop other accounts in the same tick. A failure to list accounts MUST end the tick without writes and without throwing.

#### Scenario: ONB-27 one failing account does not stop the others
- **GIVEN** running jobs in workspaces A and B, where in a first run A's token exchange fails, in a second run A's Gmail list returns a malformed body, and in a third run the account listing rejects
- **WHEN** the tick runs each time
- **THEN** in the first two runs A's job and `capture_items` are unchanged while B's job advances and its mail is held; in the third run no Gmail or token request is made and no row changes; every run resolves without throwing

### Requirement: ONB-28 Missing mail fields never wedge the backfill
A message without a `From` header SHALL be counted and not enqueued, a null subject or snippet SHALL be enqueued as null, and a message deleted since listing (`messages.get` 404) SHALL be counted and skipped.

#### Scenario: ONB-28 messages with missing fields are counted and the job still finishes
- **GIVEN** a page of four messages: complete, no subject and no snippet, no `From`, and one whose get returns 404
- **WHEN** the tick runs
- **THEN** two items are held (the second with null subject and snippet), `processed` is 4 and the job is `done`

### Requirement: ONB-29 Connecting Google starts the backfill, disconnecting or switching account restarts it, and the connections page shows progress
A successful Google connect callback SHALL start the backfill, and a failing start MUST NOT fail the connect. Deleting the connection MUST delete its job in the same transaction; a start after an account switch MUST reset the job to a new 90-day window from zero. The connections page at `/settings/connections` SHALL show a panel that starts or reads the job, polls it while running, shows percent, approximate time left and stalled, and is hidden when not connected.

#### Scenario: ONB-29 connect starts a job, re-consent keeps it, a switch or a reconnect restarts it
- **GIVEN** an app built by `createApp` with the connections deps and an `afterConnect` hook calling `startBackfill`, a stub Google token endpoint returning `a@x.com` or `b@x.com` as asked, a fixed clock, real Postgres, and signed-in user U with no connection
- **WHEN** U completes the callback as `a@x.com`; the job is set to `done` with `processed` 40 and U completes it again as `a@x.com`; then as `b@x.com`; the job is set to `done` again and U completes it as `a@x.com`; U disconnects and completes it as `a@x.com`; then with a hook that throws, user V completes the callback
- **THEN** after the first callback one `running` job exists for U's connection with `processed` 0; after the second it is the same row, `done`, `processed` 40; after each switch the single row has the new email, status `running`, `processed` 0, a null page token and `window_start` 90 days before the clock; after the disconnect U has no job row and after the last callback one job exists with the new connection id and `processed` 0; V's callback still redirects to `/settings/connections?connected=google` and V's connection is stored

#### Scenario: ONB-29 the connections page shows the progress panel and its failure states
- **GIVEN** `ConnectionsPage` at `/settings/connections` with one connection and a fake onboarding client passed to `BackfillPanel`: for U `start` returns running (`processed` 250, estimate 1000, `percent` 25, `secondsRemaining` 300) and the next `get` returns done (`processed` 1000); for V `start` returns `not_connected`; for W `start` returns `unavailable`
- **WHEN** each user opens the page and the poll interval elapses
- **THEN** U's page calls `start` once, shows 25%, "About 5 minutes left (estimate)" and the approximate-count note, then shows "Done: 1000 messages read" and stops polling; V's page shows no panel and no progress bar; W's page shows an alert with a Retry button, and Retry calls `start` again
