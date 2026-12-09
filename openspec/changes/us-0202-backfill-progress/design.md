# Design: 90-day backfill and progress

## Decisions a builder could get wrong

- **Build order.** Starts after #72 (and its #69 queue). From capture it uses the token exchange and the queue's held insert; from connections the target listing and the refresh-token read. `listSyncTargets`, `readRefreshToken` and the token exchange come from #72 and are not on main yet: use the names and signatures #72 actually builds. All are imported through the capability `index.ts`; if the token exchange is not exported from capture's `index.ts` yet, this change adds that export (a one-line edit to capture). Connections gains one read, `activeConnection(pool, who)` returning `{ id, accountEmail } | null` for the caller's active Google connection, exported from its `index.ts`. Onboarding owns the Gmail `messages.list` and `messages.get` calls of the backfill (injected fetch), so it needs nothing else from #72.
- **One job per `(workspace_id, user_id, account_email)`, tied to its connection.** The job stores `connection_id` (references `mailbox_connections(id) on delete cascade`). Disconnect deletes the connection row (ONB-07, and #106's purge transaction), so the job goes in the same statement and transaction; a reconnect inserts a new connection row with a new id and the start creates a fresh job (processed 0, new window). An in-place re-consent keeps the connection row (upsert on `(workspace_id, user_id, provider)`), so the job and its progress are kept. This works in either build order with #106 and needs no change to it: the cascade is a referential action, which bypasses forced RLS, so no delete policy or grant on `onboarding_backfills` is needed. A re-consent that switches to another Google account keeps the old account's job (same connection id) until disconnect; it is not visited by the tick (not a sync target) and not returned by `GET` (which reads the job for the active connection's id and email).
- **Window start** fixed at creation as `now() - interval '90 days'` and never recalculated, so a resume reads the same window. Status is `running` or `done`; there is no `failed` status. A failure leaves the job `running` and retried next tick; the view derives `stalled` (running and `updated_at` older than 10 minutes), so no write is needed to show it.
- **Idempotent start.** `startBackfill(pool, who)` reads `activeConnection`; none answers `not_connected`. Then `insert ... on conflict (workspace_id, user_id, account_email) do nothing`, then select the row for that connection id and email. Two concurrent starts give one row and the same view.
- **Trigger.** The connection deps gain an optional `afterConnect(who)`; the Google callback calls it after the connection upsert has committed and before the success redirect. `apps/api/src/main.ts` passes `(who) => startBackfill(pool, who)` from the onboarding index (connections must not import onboarding, which imports connections). A rejected or thrown hook is logged as `backfill start failed` (no email, no token) and the callback still redirects to `?connected=google`: the connection is stored, and `BackfillPage` calls `POST` on open, which starts the job. Absent hook (tests, older wiring): connect behaves as today.
- **No new cross-tenant function.** The tick lists accounts with #72's `listSyncTargets`, then per target opens a workspace transaction (both `app.workspace_id` and `app.user_id`) and takes that user's `running` job for that account. A job whose connection is in `error` is not visited; it shows `stalled` and resumes after the owner re-consents (same connection row). A tick racing a disconnect finds its checkpoint update matching 0 rows (the job is gone) and stops; a page it enqueued just before is the residual race #106 already accepts.
- **Paging and checkpoint.** Per page: `messages.list` with `q=after:<epoch seconds of window start>`, `maxResults=100`, the stored `page_token`. Fetch each message with `format=metadata` (From, Subject) plus `snippet`, bounded concurrency 10, with no transaction held. Enqueue each with source id `<account_email>:<message id>` (the same key as #72, so overlap with live sync dedupes). Then one guarded update: `set page_token = next, processed = processed + n, total_estimate = coalesce(total_estimate, resultSizeEstimate), updated_at = now(), status = 'done' and finished_at when next is null, where id = $1 and status = 'running' and page_token is not distinct from $prev`. Zero rows updated means another run advanced it: stop without counting. A crash before the update redoes the page and the queue dedupes; the counter moves once per page.
- **Time box.** A tick loops pages per job for at most 45 s, then returns; the next tick resumes at the checkpoint.
- **Empty or missing fields.** A message with no From is counted as processed and not enqueued (nothing for the sender check); null Subject and `snippet` are passed as null. A `messages.get` 404 (deleted since listing) is counted and skipped. Any other get error aborts the page: nothing is written, the checkpoint stays.
- **Progress view.** `backfillProgress(row, now)`: `percent` is 100 when done; while running `floor(100 * processed / estimate)` capped at 99, 0 when the estimate is null or 0; `estimate` is raised to `processed` if lower; secondsRemaining is `round((estimate - processed) * elapsed / processed)`, null when `processed` is 0 or done; `stalled` is true only when status is `running` and `updated_at < now - 10 minutes` (exactly 10 minutes is not stalled). `now` is passed in (routes use the request clock), never read inside the function. The estimate is Gmail's resultSizeEstimate, so it is approximate and the view must say so.
- **HTTP answers.** `POST`: no session 401; no active connection for the caller 404 `not_connected` (checked with `activeConnection`); database failure 503 `unavailable`; success 202 with the view (new or existing job). `GET`: no session 401; no active connection, or no job for it, 404 `no_backfill`; database failure 503. No body or id is read, so there is no 400 path.
- **Mail is data.** Subject and snippet are only passed to the queue; they are not logged, not in errors and not in the job row. The worker logs counts only.

## Data model

`onboarding_backfills` (`-- owner: onboarding`): `id uuid primary key default gen_random_uuid()`, `workspace_id` (references `workspaces`, on delete cascade), `user_id` (references `users`, on delete cascade), `connection_id uuid not null` (references `mailbox_connections(id)`, on delete cascade), `account_email` (lowercase check), `window_start timestamptz not null`, `status` (`running` | `done`, check), `page_token text`, `processed int not null default 0 check (processed >= 0)`, `total_estimate int check (total_estimate >= 0)`, `started_at`, `updated_at`, `finished_at`; `unique (workspace_id, user_id, account_email)`.

- Tenant column `workspace_id`. Enable and force RLS; select, insert and update policies for `mycrm_app` on `app.workspace_id` and `app.user_id` (the shape of `mailbox_connections`); no delete policy, so rows leave only by the workspace, user or connection cascade (referential actions bypass forced RLS). Grants: select, insert, and update on `page_token, processed, total_estimate, status, updated_at, finished_at` only. Audit trigger `audit_row_change('id', 'workspace_id')`; ADR-0010 stores ids and column names, never values. Isolation-harness fixture added.
- `page_token` is an opaque Gmail cursor, not a secret; the API never returns it.
- Retention: the row is kept until the connection, the workspace or the user is deleted; it holds counts and timestamps only. Existing rows: none.

## Contracts

- `packages/shared`: `BackfillProgress = { status: "running" | "done"; processed: number; estimate: number | null; percent: number; secondsRemaining: number | null; stalled: boolean; startedAt: string }` (ISO string). `window_start` and `page_token` are not exposed.
- `apps/api/package.json` `exports` gains `"./onboarding": "./src/capabilities/onboarding/index.ts"` beside #72's `./capture`; the worker imports `runBackfillTick` through it (the same deliberate exception as #72). The api mounts `backfillRoutes` in `app.ts`.
- `ConnectionDeps.afterConnect?: (who: Who) => Promise<void>`, optional; `activeConnection` exported from the connections `index.ts`. The callback's redirects (ONB-02 to ONB-05) are unchanged.
- `apps/web/src/api.ts` gains an onboarding client: `start()` and `get()` returning the view, `not_connected`, `no_backfill`, `unauthenticated` or `unavailable`.
- No device API; the extension is unaffected.

## Failure modes

- The target listing fails: the tick logs and returns without writes; the next tick retries.
- Token read or exchange fails for an account: that account is skipped, its job unchanged, other accounts continue (nothing enqueued).
- Gmail list or get fails, times out or returns a malformed body: nothing is written for the page, the checkpoint stays, retried next tick.
- Database fails during enqueue or the checkpoint: the page is redone next tick; the queue dedupes.
- Gmail 401 or 403 mid-run: treated as a provider failure above; the view shows `stalled` until the owner reconnects.
- Routes: a database failure answers 503 `unavailable`.
- The connect hook fails: logged, connect still succeeds; the page's `POST` on open starts the job.
- The page's `POST` or `GET` fails (network or 503): an alert with Retry; polling stops until Retry. 401 sends the user to `/sign-in` (the shell already does).

## Alternatives

- Reuse #72's catch-up path with a 90-day `after:`: rejected, it has no progress, no estimate and no per-page checkpoint, and it is bounded to an hour.
- A `security definer` function listing running jobs across workspaces: rejected, the target listing already yields the accounts and this adds no privileged surface.
- Make #106 delete the job in its purge, or make `startBackfill` reset a job whose connection was replaced: rejected for the cascade, which removes the job in the disconnect transaction in any build order, needs no delete policy, and leaves no reset path a stale tick could race.
- A counter kept in memory or derived from `capture_items`: rejected, it would not survive a restart and would mix live-synced mail into the count.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0005 (read only, no sends, no admission call), ADR-0007 (no model call), ADR-0009 (token only via the encrypted store), ADR-0010 (audited, ids only), rule 6 (mail is data) and rule 7 (fail closed).
- No new ADR: the table holds counters and an opaque provider cursor, not mail text; the account email is already stored by connections; retention is stated above.

## Wiring

- Forms: None. `BackfillPage` has no form; on open it calls `POST /api/onboarding/backfill` (start or existing job), then `GET /api/onboarding/backfill` every 5 s while `running`, and stops when `done`. Success shows a `<progress>` bar with the percent, "About N minutes left (estimate)" or "Estimating..." when seconds remaining is null, the note that the total is Gmail's approximate count, "Done: N messages read" when done, and "Paused, retrying; reconnect Google if this stays" when stalled. `not_connected` shows a "Connect Google" link (`.button`) to `/api/connections/google/start`. `unavailable` shows `.alert` "We can't load the mail import right now" with a Retry `.button`. An `?error=` query from the callback shows `.alert` "Connecting Google failed" above the rest. Styling uses `.page`, `.button`, `.alert` and `.muted` from `apps/web/src/styles.css`.
- Navigation: `Root.tsx` serves `BackfillPage` inside the shell at `/settings/connections`, where the Google callback already redirects after success and failure; the home page `/` gets a "Mail import" link to it.

## Access

- Read: a signed-in user reads only their own job in their workspace (policy on `workspace_id` and `user_id`); the worker reads jobs under the same two settings per target.
- Write: only the onboarding capability (start as the user; tick as the worker for that user's job); no delete.
- Filter: every query runs in a workspace transaction setting `app.workspace_id` and `app.user_id`; the routes also filter on `user_id` from the session.
- Volume: one row per user and account; a read returns at most one row, no aggregation needed.
- Access columns: `workspace_id`, `user_id`, `connection_id`, `account_email` and `window_start` are set at insert from the session and the connection and are not in the update grant, so the user cannot change them.
