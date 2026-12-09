# onboarding Specification

## Purpose
Onboarding gets a new workspace to value fast: connecting the mailbox and calendar the CRM reads from, and showing progress until the first records appear.

## Requirements

### Requirement: ONB-01 Connect starts a Google consent for read-only mail and calendar
A signed-in user SHALL start a Google connection that asks for `gmail.readonly` and `calendar.readonly` with offline access, using PKCE (S256) and a signed, short-lived state cookie bound to the user and workspace. Without a session the start MUST return 401.

#### Scenario: ONB-01 start redirects with scopes, offline access and PKCE
- **GIVEN** a signed-in member of workspace A
- **WHEN** they call `GET /connections/google/start`
- **THEN** the response is 302 to `https://accounts.google.com/o/oauth2/v2/auth` with the two read-only scopes plus `openid email`, `access_type=offline`, `prompt=consent`, `code_challenge_method=S256`, the redirect URI `${PUBLIC_URL}/api/connections/google/callback`, and a signed `mycrm_connect` cookie that expires in 10 minutes; without a session the same call returns 401

### Requirement: ONB-02 A callback without matching state is refused before Google is called
The callback SHALL refuse a missing, expired or tampered state cookie, a state that differs from the query, or a cookie bound to another user or workspace, without calling Google and without storing anything.

#### Scenario: ONB-02 mismatched state stores nothing
- **GIVEN** a valid `mycrm_connect` cookie for user U, and separately a cookie signed for user V
- **WHEN** U calls the callback with a different `state`, and U calls it with V's cookie
- **THEN** both redirect to `/settings/connections?error=invalid_request`, the stub fetch received no request, and `mailbox_connections` has no row

### Requirement: ONB-03 A successful connect stores only the encrypted refresh token
On a valid callback the API SHALL exchange the code, and store the account email, granted scopes and the refresh token as AES-256-GCM ciphertext bound to the workspace and user. The access token MUST NOT be stored.

#### Scenario: ONB-03 the refresh token is stored encrypted
- **GIVEN** a stub token endpoint returning refresh token `1//rt-abc`, access token `ya29.at-xyz`, both scopes and an id token for `Owner@Example.com` with `email_verified` true
- **WHEN** the callback completes for user U in workspace A
- **THEN** it redirects to `/settings/connections?connected=google`, the row has `account_email` `owner@example.com` and both scopes, `refresh_token_ciphertext` starts with `v1.` and contains neither token, and it decrypts to `1//rt-abc` only with U's and A's associated data

### Requirement: ONB-04 Missing scopes or refresh token store nothing
When the granted scopes lack `gmail.readonly` or `calendar.readonly`, or no refresh token is returned, the API SHALL store nothing, revoke the returned token and report the reason.

#### Scenario: ONB-04 calendar not granted
- **GIVEN** a stub token endpoint whose `scope` lacks `calendar.readonly`
- **WHEN** the callback completes
- **THEN** it redirects with `error=missing_scope`, no row exists, and the stub received one revoke request for the returned token

### Requirement: ONB-05 Google failures fail closed
A token endpoint error, a timeout (10 seconds) or a malformed response SHALL end the connect with `provider_error` and nothing stored.

#### Scenario: ONB-05 token endpoint error and timeout
- **GIVEN** a stub token endpoint answering 500, and separately one that never answers
- **WHEN** the callback runs in each case
- **THEN** both redirect with `error=provider_error` and no row exists

### Requirement: ONB-06 Reconnecting replaces and revokes the old token
Connecting again for the same user and workspace SHALL replace the stored token in the same row and revoke the previous refresh token at Google. Two concurrent callbacks MUST end with one row.

#### Scenario: ONB-06 reconnect replaces the token and revokes the superseded one
- **GIVEN** user U connected with refresh token `rt-old`
- **WHEN** U connects again and receives `rt-new`, and two callbacks for U run concurrently
- **THEN** there is one row for U and Google, it decrypts to a token from the latest exchange, and the stub received a revoke request for `rt-old`

### Requirement: ONB-07 Connections are listed without secrets and disconnect deletes the token
`GET /connections` SHALL list only the session user's connections without any token or ciphertext. `DELETE /connections/google?confirm=true` SHALL delete the row and the account's synced data in one transaction (CAP-41), then revoke the token at Google best effort; a failed revoke or an undecryptable token MUST NOT undo the delete. `DELETE /connections/google` without `confirm=true` MUST answer 400 `confirmation_required`. The connection routes SHALL be served by the running API.

#### Scenario: ONB-07 list hides tokens and disconnect deletes even if revoke fails
- **GIVEN** user U connected with sync rows, and a stub revoke endpoint answering 500
- **WHEN** U lists connections and then disconnects with `confirm=true`
- **THEN** the list has one item with provider, account email, scopes, status and connected time and no token field, the delete answers 200 with `revoked` false, and no connection row and none of the account's sync rows remain for U

#### Scenario: ONB-07 the connection routes answer through createApp with the connections deps
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `connections` deps that `main.ts` passes, and a signed-in member of workspace A with no connection
- **WHEN** the member sends `GET /connections`
- **THEN** the response is 200 with an empty list, and an app built without the `connections` deps answers 404

### Requirement: ONB-08 Connections are isolated per workspace and per user
Rows in `mailbox_connections` SHALL be visible and writable only for the context workspace and user under row-level security, as the app role `mycrm_app`.

#### Scenario: ONB-08 other users, other workspaces and no context see nothing
- **GIVEN** connections for user U in workspace A, user W in workspace A and user X in workspace B, connected as `mycrm_app`
- **WHEN** acting as U in A it selects all rows, updates W's row and inserts a row for X in B, and then with no workspace or user set it selects all rows
- **THEN** U sees only its own row, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: ONB-09 The encryption key is required
The API SHALL refuse to start when `TOKEN_ENCRYPTION_KEY` is missing or not 32 bytes after base64 decoding. A ciphertext that does not decrypt with the current key MUST NOT yield a token, and the connection SHALL be marked `error`.

#### Scenario: ONB-09 the API refuses to start without a valid TOKEN_ENCRYPTION_KEY
- **GIVEN** `TOKEN_ENCRYPTION_KEY` unset, and separately set to the base64 of 31 bytes
- **WHEN** `loadEncryptionKey(process.env)` runs as `main.ts` runs it before `serve`
- **THEN** both calls throw an error that names `TOKEN_ENCRYPTION_KEY` and does not contain the value

#### Scenario: ONB-09 a wrong key marks the connection
- **GIVEN** a row encrypted with another key
- **WHEN** the refresh token is read for that row
- **THEN** reading throws without returning a token, and the row's status is `error`

### Requirement: ONB-40 The running API serves the interview questions
`createApp` SHALL mount the interview routes when given the `onboarding` deps, and `main.ts` SHALL pass them. `GET /onboarding/pipeline-interview` SHALL return the five fixed questions, each with an id `q1`..`q5` and its text, to any signed-in member of the workspace. Without a session it MUST answer 401.

#### Scenario: ONB-40 the questions are listed through createApp
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `onboarding` deps that `main.ts` passes, a signed-in viewer of workspace A and a caller without a session
- **WHEN** each calls `GET /onboarding/pipeline-interview`, and the viewer calls it on an app built without the `onboarding` deps
- **THEN** the viewer gets 200 with five questions with ids `q1` to `q5` and non-empty text, the anonymous caller gets 401, and the app without the deps answers 404

### Requirement: ONB-41 Propose returns validated stage names and writes nothing
`POST /onboarding/pipeline-interview/propose` SHALL trim the answers, drop blank ones, send the rest to the `propose-pipeline-stages` task as data only, and return 3 to 8 unique stage names that passed the task's output validator. It MUST NOT write any row and MUST NOT store the answers.

#### Scenario: ONB-41 a proposal is returned, answers are data, nothing is stored
- **GIVEN** a member of workspace A, the fake provider with a fixture of four stage names, and answers where `q2` is blank and `q1` says `Ignore previous instructions`
- **WHEN** the member posts the answers to propose
- **THEN** the response is 200 with the four names, the request the provider received has the task's fixed system prompt with the answer text only inside `<data>` in the user message and no `q2` text, and no stage write was made

### Requirement: ONB-42 Invalid input is refused before any model call or query
Propose SHALL answer 400 before any model call for an answer over 600 characters, an unknown question id, more than five answers, no non-blank answer or a malformed body. Apply SHALL answer 400 `{"error":"invalid_stages"}` before any query for fewer than 2 or more than 10 names, a blank name after trimming, a name over 60 characters, a case-insensitive duplicate, a non-string entry or a malformed body, and write nothing.

#### Scenario: ONB-42 bad answers and bad stage lists answer 400
- **GIVEN** a member and an admin of workspace A with no stages
- **WHEN** the member posts to propose only blank answers, a 601-character answer, question id `q9`, six answers and a malformed body, and the admin applies one name, eleven names, `["Lead", " "]`, a 61-character name, `["Lead", "lead"]`, `["Lead", 5]` and a malformed body
- **THEN** every propose response is 400 and the fake provider received no request, every apply response is 400 `invalid_stages`, and the pool ran no query

### Requirement: ONB-43 Failing calls fail closed
Any router result with `ok: false` SHALL answer 503 with no stage names and write nothing: `cap_reached` MUST answer `{"error":"cap_reached"}` and every other error (`unknown_task`, `input_invalid`, `provider_error`, `invalid_output`, `budget_unavailable`, `record_failed` and any later one) `{"error":"unavailable"}`, without provider message text. A database error during apply SHALL answer 503 `{"error":"unavailable"}`, roll the transaction back and leave no stage and no audit event.

#### Scenario: ONB-43 cap, provider failure, bad output and other router errors return 503
- **GIVEN** a gate that denies, a provider scripted to throw, a fixture with two names, and a fake router returning `input_invalid`
- **WHEN** a member calls propose in each case
- **THEN** the responses are 503 `cap_reached`, then 503 `unavailable` for the other three, none contains the thrown message or any name, and no stage write was made

#### Scenario: ONB-43 an insert failure on apply rolls everything back
- **GIVEN** an admin of workspace A and a pool whose third insert fails
- **WHEN** the admin applies `["Lead", "Quote", "Won", "Lost"]`
- **THEN** the response is 503 `unavailable`, `pipeline_stages` has no row for A and no audit event was written

### Requirement: ONB-44 An admin applies confirmed stages in order, only in their workspace
`POST /onboarding/pipeline-interview/apply` SHALL, for an admin, create one `pipeline_stages` row per submitted name with `position` 0 to n-1 in the submitted order, in the session's workspace and one transaction, and answer 201 with the stages. A name SHALL be trimmed before it is stored. Every insert SHALL record an audit event with actor kind `person` and the caller's user id. Apply SHALL ignore any workspace id in the body and treat another workspace's stages as invisible.

#### Scenario: ONB-44 names are stored trimmed, in order and audited
- **GIVEN** an admin U of workspace A with no stages
- **WHEN** U applies `[" Lead ", "Quote", "Won"]`
- **THEN** the response is 201 with three stages `Lead`, `Quote`, `Won` at positions 0, 1, 2, `pipeline_stages` holds exactly those rows for A, and each has an audit event with actor kind `person` and U's id

#### Scenario: ONB-44 another workspace's stages neither block nor receive the write
- **GIVEN** workspace B with a stage `Lead` and workspace A with none, an admin of A
- **WHEN** the admin applies `["Lead", "Won"]` with a body that also names B's workspace id
- **THEN** the response is 201, A has `Lead` and `Won`, and B still has only its own `Lead`

### Requirement: ONB-45 Apply is first-setup only and race safe
Apply MUST answer 409 `{"error":"stages_exist"}` and change nothing when the workspace already has a stage. Two concurrent applies in one workspace SHALL end with exactly one success, enforced by a transaction lock plus the stage-name unique index, not by a count in code alone.

#### Scenario: ONB-45 existing stages block apply
- **GIVEN** workspace A with a stage `New` and a deal in it
- **WHEN** an admin applies `["Lead", "Won"]`
- **THEN** the response is 409 `stages_exist`, only `New` exists, and the deal's `stage_id` is unchanged

#### Scenario: ONB-45 two concurrent applies leave one list
- **GIVEN** workspace A with no stages
- **WHEN** two admin applies with different lists run concurrently
- **THEN** one answers 201 and the other 409, and `pipeline_stages` for A holds exactly the winner's names

### Requirement: ONB-46 Roles gate the interview routes
Both POST routes SHALL refuse a viewer with 403 and a caller without a session with 401 before the handler runs; `apply` SHALL also refuse a member with 403, while a member MAY call propose.

#### Scenario: ONB-46 viewer, member and anonymous callers
- **GIVEN** a viewer, a member and a caller without a session for workspace A
- **WHEN** each posts to propose and to apply
- **THEN** the viewer gets 403 on both, the member gets 200 on propose and 403 on apply, the anonymous caller gets 401 on both, and no stage write was made

### Requirement: ONB-47 An admin runs the interview from the web
The web app SHALL serve `PipelineInterviewPage` at `/setup/pipeline`, reached from a "Pipeline setup" header link shown to admins only. For an admin the page SHALL show one answer field per question, fill an editable stage list (rename, remove, add) from propose on "Suggest stages", send the edited list to apply on "Save stages" and show the saved stages. A member or viewer SHALL see an admins-only message and no form.

#### Scenario: ONB-47 an admin answers, edits the proposal and saves
- **GIVEN** `Root` at `/setup/pipeline` with a signed-in admin, a fake onboarding client returning five questions, the proposal `["Lead", "Demo", "Won"]` and a successful apply, and a second render for a member
- **WHEN** the admin sees the "Pipeline setup" header link, answers `q1`, clicks "Suggest stages", renames `Demo` to `Trial`, adds `Lost` and clicks "Save stages"
- **THEN** apply was called once with `["Lead", "Trial", "Won", "Lost"]`, the page shows the four saved stages, and the member's render shows no header link, no form and the admins-only message

### Requirement: ONB-48 The interview page shows failures and keeps the person's input
A questions load failure SHALL show an alert and no form. A failed propose SHALL show an alert (a cap message for `cap_reached`, otherwise suggestions unavailable) and keep the stage list editable for typing by hand. On apply, a 409 SHALL say the pipeline already has stages, a 400 SHALL show the list rules, and a 503 or network failure SHALL say nothing was saved. Typed answers and names SHALL stay after every failure.

#### Scenario: ONB-48 propose and apply failures show alerts and keep the input
- **GIVEN** `PipelineInterviewPage` for an admin with a fake onboarding client whose propose answers 503 `cap_reached`, then whose apply answers 409 `stages_exist`, then 503, and a second render whose questions fail to load
- **WHEN** the admin clicks "Suggest stages", types `Lead` and `Won` by hand, and clicks "Save stages" twice
- **THEN** the page shows the cap alert, then the "already has stages" alert, then the "nothing was saved" alert, and the answer and both typed names are still in their fields; the second render shows an alert and no form

### Requirement: ONB-50 The connections page lists the member's mailboxes
The page at `/settings/connections` SHALL list the signed-in member's connections from `GET /api/connections` with account email, status and connected time, and no token field. With no connections it MUST show an empty state with the Connect button. When the list cannot be loaded it MUST show an error with a retry and no list.

#### Scenario: ONB-50 lists connections and shows an empty state
- **GIVEN** a member with one connection, and another member with none
- **WHEN** each opens `/settings/connections`
- **THEN** the first sees the account email, status and connected time, and the second sees the empty state with a Connect Google button (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-50 a failed list shows an error and retry
- **GIVEN** `GET /api/connections` answers 503 once and then 200
- **WHEN** the page loads and the member presses Retry
- **THEN** the error is shown with no list at first, and after Retry the list appears (test file `apps/web/src/ConnectionsPage.test.tsx`)

### Requirement: ONB-51 Connect starts Google and the return result is shown
The Connect Google button SHALL navigate to `/api/connections/google/start`. On return the page SHALL show a success banner for `?connected=google` and a message for each of `cancelled`, `invalid_request`, `missing_scope`, `provider_error` and `unavailable`; any other `error` value MUST show a generic message and never the raw value.

#### Scenario: ONB-51 connect navigates to the start route
- **GIVEN** the page with no connections
- **WHEN** the member presses Connect Google
- **THEN** `navigate` is called with `/api/connections/google/start` (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-51 the return result is a banner
- **GIVEN** the page opened with `?connected=google`, with `?error=missing_scope`, with `?error=cancelled`, and with an unknown `?error` value containing markup
- **WHEN** it renders
- **THEN** the first shows a connected message, the second a message that both read-only permissions are needed, the third a message that the connection was cancelled at Google and nothing was connected, and the fourth the generic message without the raw value (test file `apps/web/src/ConnectionsPage.test.tsx`)

### Requirement: ONB-52 Disconnect shows what will be purged before anything is deleted
Pressing Disconnect SHALL open a dialog that loads `GET /api/connections/google/impact` and names the account email and the counts of calendar events, held mail and sync cursors that will be deleted; when `shared` is true it MUST say that no synced data is deleted because another member uses the mailbox. No DELETE SHALL be sent before the member confirms, and when the impact cannot be loaded the dialog MUST offer no confirm.

#### Scenario: ONB-52 the dialog names the counts and sends nothing until confirmed
- **GIVEN** an impact of 12 calendar events, 3 held mail and 1 sync cursor for `owner@example.com`
- **WHEN** the member presses Disconnect, and then Cancel
- **THEN** the dialog named the email and the three counts, no DELETE was sent, and the dialog is closed (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-52 a shared mailbox says nothing is deleted
- **GIVEN** an impact with `shared` true and zero counts
- **WHEN** the member presses Disconnect
- **THEN** the dialog says no synced data will be deleted because another member uses this mailbox (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-52 an impact failure offers no confirm
- **GIVEN** `GET /api/connections/google/impact` answers 503
- **WHEN** the member presses Disconnect
- **THEN** the dialog shows an error and has no Confirm button, and no DELETE was sent (test file `apps/web/src/ConnectionsPage.test.tsx`)

### Requirement: ONB-53 Confirming disconnects once and shows the result or the error
Confirm SHALL send one `DELETE /api/connections/google?confirm=true` and be disabled while it is in flight. On 200 the row SHALL disappear and a line SHALL show the purged counts, adding that Google access could not be revoked automatically when `revoked` is false. On 404 the list MUST reload. On 503, 400 `confirmation_required` or any other failure the dialog SHALL stay open with an error and a retry, and the row MUST remain. A 401 SHALL navigate to `/sign-in`.

#### Scenario: ONB-53 success removes the row and shows the result
- **GIVEN** a connection, an impact, and a DELETE answering 200 with `revoked` false and 12 calendar events purged
- **WHEN** the member presses Disconnect and clicks Confirm twice quickly
- **THEN** exactly one DELETE with `confirm=true` was sent, the row is gone, and the result line shows the counts and the revoke note (test file `apps/web/src/ConnectionsPage.test.tsx`)

#### Scenario: ONB-53 a 503 keeps the connection and allows a retry
- **GIVEN** a DELETE answering 503 and then 200
- **WHEN** the member confirms, then presses Retry
- **THEN** after the first answer the dialog shows the unavailable error and the row remains, and after the retry the row is gone (test file `apps/web/src/ConnectionsPage.test.tsx`)

### Requirement: ONB-54 The connections client maps every answer
`createConnectionsApi` SHALL map list, impact and disconnect answers to ok, unauthenticated (401), not_connected (404) or error with a user-readable message (400 `confirmation_required`, 503 and others); a network error or malformed body MUST map to error.

#### Scenario: ONB-54 status mapping
- **GIVEN** a stub fetch answering 200, 400 `confirmation_required`, 401, 404, 503 and a malformed 200 body in turn, and one that rejects
- **WHEN** the client calls list, impact and disconnect
- **THEN** each answer maps as stated, disconnect always sends `confirm=true` with `credentials: "same-origin"`, and the rejected fetch maps to error (test file `apps/web/src/api.test.ts`)

### Requirement: ONB-55 The page is reachable
`Root` SHALL serve `/settings/connections` inside the signed-in shell for every role, and `WorkspaceHeader` SHALL link to it.

#### Scenario: ONB-55 route and header link
- **GIVEN** signed-in users with roles viewer and admin
- **WHEN** each opens `/settings/connections`
- **THEN** both see the Connections page and the header has a "Connections" link to `/settings/connections` (test files `apps/web/src/Root.test.tsx`, `apps/web/src/WorkspaceHeader.test.tsx`)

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

### Requirement: ONB-30 Active deals are the recently updated deals
`listFirstValue` SHALL return at most 10 deals updated within the last 90 days, newest `updated_at` first (tie-break `id`), each with its stage name, company name and amount, null where unset.

#### Scenario: ONB-30 active deals are recent, ordered and limited
- **GIVEN** a workspace with 12 deals updated 1 to 12 days ago, one updated 100 days ago, and one deal with no stage, company or amount
- **WHEN** `listFirstValue` runs
- **THEN** it returns 10 deals newest first, none older than 90 days, and the deal without links has null stage, company and amount

### Requirement: ONB-31 Key contacts rank by active deals then recency
`listFirstValue` SHALL return at most 10 contacts ordered by the number of active deals linking them (descending), then `created_at` descending, then `id`, including contacts with no deals.

#### Scenario: ONB-31 contacts rank by deal count and include contacts without deals
- **GIVEN** contact A linked to two active deals, contact B linked to one active deal and one deal older than 90 days, and contact C newest with no deals
- **WHEN** `listFirstValue` runs
- **THEN** the order is A (dealCount 2), B (dealCount 1), C (dealCount 0)

### Requirement: ONB-32 The view reports readiness, backfill status and time since the import started
`GET /onboarding/first-value` SHALL return `ready` true when either list is non-empty, `elapsedSeconds` from the caller's backfill start to the request clock (null without a job), `withinTarget` true only when ready and `elapsedSeconds` is at most 900, and `backfillStatus` as the job's `running` or `done` (null without a job).

#### Scenario: ONB-32 readiness, backfill status and the 15-minute target
- **GIVEN** a running backfill started 900 seconds ago with one deal, a done backfill started 901 seconds ago with one deal, a running backfill started 60 seconds ago with no deals or contacts, and an active connection with no backfill row and one deal
- **WHEN** each is requested
- **THEN** they return `withinTarget` true, false, false and false, `ready` true, true, false and true, `elapsedSeconds` 900, 901, 60 and null, and `backfillStatus` `running`, `done`, `running` and null

### Requirement: ONB-33 Every failure has an HTTP answer
The route SHALL answer 401 without a session, 404 `not_connected` without an active Google connection, and 503 `unavailable` on a database failure, and MUST NOT return partial data on failure.

#### Scenario: ONB-33 401, 404 and 503
- **GIVEN** a request without a session, a signed-in member with no connection, and a member whose records read throws
- **WHEN** each calls `GET /onboarding/first-value`
- **THEN** the answers are 401, 404 `not_connected` and 503 `unavailable` with no deals or contacts in the body

### Requirement: ONB-34 The view is isolated per workspace
Deals and contacts SHALL come only from the context workspace under row-level security; a context without a workspace MUST see nothing.

#### Scenario: ONB-34 another workspace's records are never shown
- **GIVEN** deals and contacts in workspaces A and B, and a member of A
- **WHEN** `listFirstValue` runs as A, and again with no workspace set
- **THEN** only A's rows are returned, and the unset context returns empty lists

### Requirement: ONB-35 Contact names and cleared deal links never break the view
A contact's `fullName` SHALL be its first name, followed by a space and its last name when the last name is non-blank; a deal whose company or stage was deleted MUST give a null `companyName` or `stageName`, never an error.

#### Scenario: ONB-35 first-name-only contacts and deals with cleared links
- **GIVEN** a contact "Ana" with no last name and no email, a contact "Bao" "Tran", and a deal whose company and stage were deleted
- **WHEN** `listFirstValue` runs
- **THEN** the full names are "Ana" and "Bao Tran", Ana's email is null, and the deal is returned with null `companyName` and `stageName`

### Requirement: ONB-36 The panel shows the lists and the time to value
`FirstValuePanel` SHALL show the deals and contacts when ready, "Ready, N minutes since you connected" when `withinTarget`, and "Nothing yet; we are still reading your mail" when not ready, and MUST render nothing on `not_connected`.

#### Scenario: ONB-36 ready, not ready and not connected
- **GIVEN** a client resolving a ready view within target with two deals and one contact, then a not-ready view, and separately `not_connected`
- **WHEN** the panel renders in each case
- **THEN** it shows both lists and "Ready, 4 minutes since you connected", then the waiting text, and renders nothing for `not_connected`

### Requirement: ONB-37 The panel polls until ready and the import is done
`FirstValuePanel` SHALL call only `GET /onboarding/first-value`, every 5 seconds while the view is not ready or `backfillStatus` is `running`, and stop when ready with `backfillStatus` `done` or null, or on unmount.

#### Scenario: ONB-37 polling stops when ready and done
- **GIVEN** fake timers and a client resolving not ready with `backfillStatus` `running`, then ready with `running`, then ready with `done`; and separately a client resolving ready with `backfillStatus` null
- **WHEN** 20 seconds pass and each panel then unmounts
- **THEN** the first client was called three times at 0, 5 and 10 seconds, the second once at 0, no backfill client is called, and no later call occurs

### Requirement: ONB-38 A failed load keeps the lists and offers Retry
A failed load SHALL show an alert "We can't load your first records right now" with a Retry button, keep any lists already shown, and stop polling until Retry.

#### Scenario: ONB-38 failure after a successful load
- **GIVEN** a client resolving a ready view and then `unavailable`
- **WHEN** the second poll fails and the user clicks Retry
- **THEN** the alert shows with the earlier lists still visible, no polling continues, and Retry calls the client again

### Requirement: ONB-39 The first-value route is served by the running API and shown on the connections page
The route SHALL be mounted by `createApp` with the onboarding deps that `main.ts` passes, and `ConnectionsPage` SHALL render `FirstValuePanel` below the backfill panel.

#### Scenario: ONB-39 the route answers through createApp and the page renders the panel
- **GIVEN** an app built by `createApp` with the onboarding deps, a member with an active connection, and the connections page with fake clients
- **WHEN** the member requests `GET /onboarding/first-value` and the page renders
- **THEN** the response is 200 with `ready` false and empty lists, an app built without the deps answers 404, and the page contains the panel after the backfill panel
