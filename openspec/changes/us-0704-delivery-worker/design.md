# Design

## Decisions

- Builds on #172's `outbound_mail` (statuses `awaiting`, `queued`, `sending`, `sent`, `failed`; its transition trigger already allows `queued -> sending -> sent|failed`, `queued|awaiting -> failed` and the text-blanking update on finished rows). This change adds no table and no column. Error codes are kebab-case (the column check requires it): the issue's `scope_missing` is stored as `scope-missing`.
- Work finder: `public.list_outbound_mail_workspaces()` (`-- owner: decisions`, `security definer`, `set search_path = ''`, `stable`, returns `setof uuid`, execute revoked from `public`, granted to `mycrm_app`). #172's migration does not create it, so this one does. It returns workspaces having any of: a `queued` or `sending` row; an `awaiting` row whose proposal is rejected; a pending send-mail proposal older than 30 days; a decided send-mail proposal decided over 30 days ago whose summary is not yet the redacted text; a finished row still holding text. A workspace therefore stays listed until redaction and purge are done. Ids only, ordered. It lists across workspaces by design (like `list_sync_targets`) and returns nothing but ids. It first checks `rolsuper or rolbypassrls` for its owner (`current_user` inside the function) and raises 42501 otherwise, as `evidence_delete_for_record` does, so a lost bypass is a logged tick error, never a silent empty list. The migration comment names the planned partial index on `proposals (workspace_id, created_at) where action_class = 'external_send'`, not added now (accepted at current scale).
- `runDeliveryTick(pool, deps)`: list, then per workspace `maintainOutbox` then `deliverQueued`, each in its own `withWorkspace` transaction with the system actor. One workspace failing is logged (job name and workspace id only, never mail text) and does not stop the others. The sender in deps is optional: the `outbound-mail` job is always registered, because expiry, closing, redaction and purge need no Google config; the worker builds the sender only when Google config is set. With no sender the tick runs `maintainOutbox` for every listed workspace and skips `deliverQueued`, so queued rows wait (and close as `abandoned` after 7 days); the worker logs `outbound mail delivery disabled: GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is not set` at start, like the capture sync warning. A listing error (including 42501) fails the whole tick and is logged with the job name.
- `deliverQueued(pool, workspaceId, deps)`: deps are `{ sender, hasScope }` (`connectionHasScope` from #172, injected from the worker entry point; decisions imports neither connections nor capture). Select `queued` rows ordered `(queued_at, id)` limit 20. For each row: (0) a row whose `from_user_id` is null (the sender's user was deleted, #172 `on delete set null`) is marked `failed` with `scope-missing` by the same guarded update, without calling the scope check or the sender; (1) scope check; false means `update ... set status = 'failed', error_code = 'scope-missing', finished_at = now() where id = $1 and status = 'queued'`; a thrown check leaves the row `queued` (fail closed, tried next pass). (2) Claim in its own committed transaction: `update ... set status = 'sending', attempts = attempts + 1 where id = $1 and status = 'queued' returning ...`; no row returned means another pass has it, skip. (3) Call the sender outside any transaction. (4) Mark in a new transaction `where id = $1 and status = 'sending'`: `sent` (with `sent_at`, `finished_at`) or `failed` with the sender's code. A crash or a failed mark leaves `sending`; code never retries a `sending` row; it closes as `abandoned` after 7 days.
- `GmailSender` is an interface: `send({ workspaceId, userId, to, subject, body })` returns `{ ok: true }` or `{ ok: false, code }`, never throws. Codes: `token-failed` (no token, undecryptable or refresh refused), `send-rejected` (Gmail 4xx), `send-unavailable` (5xx, timeout or network), `invalid-message` (a CR or LF in an address). The Gmail implementation builds a plain-text UTF-8 RFC 822 message (no From header, Gmail uses the mailbox; body base64) and POSTs it base64url as `raw` to `users/me/messages/send`. `encodeSubject` leaves printable ASCII as is and otherwise emits RFC 2047 `=?UTF-8?B?...?=` words of at most 75 characters, split on character boundaries. The access token comes from `readRefreshToken` (connections) and `refreshAccessToken` (capture), composed in the worker entry point.
- `maintainOutbox(client)` in this order, each statement guarded by its status so a rerun changes nothing: (1) expire: pending proposals with `payload->>'kind' = 'send-mail'` and `created_at` older than 30 days become `rejected`, `reject_reason = 'expired'`, `decided_at = now()`, `decided_by` null, `where status = 'pending'`; (2) close: `awaiting` rows whose proposal is `rejected` become `failed` with `not-approved`; `queued` or `sending` rows with `queued_at` older than 7 days become `failed` with `abandoned` (never sent late; `finished_at` set); (3) `select public.redact_decided_send_proposals('30 days')`; (4) purge: `update outbound_mail set subject = null, body = null` for `sent` or `failed` rows with `finished_at` older than 30 days whose proposal summary equals the redacted text.
- `redact_decided_send_proposals(older_than interval) returns integer`: `-- owner: decisions`, `security definer`, `set search_path = ''`, first checks `rolsuper or rolbypassrls` for its owner and raises 42501 otherwise (that workspace's pass then fails and the text stays held), acts only on `app.workspace_id`, sets `summary` to the fixed text `Send email (text removed after 30 days)` on proposals with kind `send-mail`, status other than `pending`, `decided_at` older than the interval and a different summary. Execute revoked from `public`, granted to `mycrm_app`.
- Trigger `proposals_guard_transition` changes by `create or replace` only (no drop): (a) `summary` may change only when `current_user <> 'mycrm_app'` (that is, inside the definer function) and the new value is the redacted text on a decided `send-mail` proposal; for the app role it stays immutable; (b) a pending proposal may be rejected with a null `decided_by` only when all hold: `old.action_class = 'external_send'`, `old.payload->>'kind' = 'send-mail'`, `old.created_at < now() - interval '30 days'`, `new.reject_reason = 'expired'` and `new.decided_at is not null`; any other decision without `decided_by` still raises 23514 (`a decision needs decided_by and decided_at`), whatever the kind, age or reason. Everything else is copied unchanged from the version on main at build time, which is #171's (`0035_proposal_undo.sql`, with the undo columns); this migration also uses `create or replace` only, never a drop.
- HTTP: no route is added, so no status codes apply. Empty inputs: a `queued` row cannot have null subject or body (#172 check); redaction and purge skip rows already cleared.
- Lists: none is exposed; batches are `(queued_at, id)` ordered with limit 20, so a pass cannot grow unbounded.
- Order with other open changes: #172 is the only declared dependency (merged as a spec, build it first). #171 (undo) already replaced `proposals_guard_transition` with `create or replace` in `0035_proposal_undo.sql` on main; this change starts from that version and adds only (a) and (b). No other open change touches `outbound_mail` or that trigger function.

## Lead decisions

- A row with a null `from_user_id` fails with the existing `scope-missing` code, not a new code: a deleted user has no mailbox scope, and the issue's fail-closed scope path stays the single code for "this sender cannot send". A distinct code later needs no migration (the column takes any kebab code).
- The expiry relaxation is limited to old send-mail proposals with reason `expired` (architect finding 1); every other undecided rejection still needs `decided_by`.
- The `outbound-mail` job is always registered and only delivery depends on Google config (architect finding 3), so retention never depends on that config.

## Wiring

Forms: None. No page, form or route is added.
Navigation: None.

## Access

- Read: the worker reads `outbound_mail` and `proposals` inside workspace transactions through the RLS select policies; the listing function returns ids only.
- Write: only `decisions` updates `outbound_mail` and the decision columns of `proposals`; the redaction function is the only writer of `summary`.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` on every statement; both definer functions that write act only on that setting.
- Volume: a pass sends at most 20 rows; maintenance statements are set updates per workspace using the #172 partial indexes (`queued_at`, `finished_at`); the proposals scans for expiry, redaction and the cross-workspace listing (every 60 s) have no dedicated index (accepted at current scale, as #172 decided; the migration comment names the planned partial index on `action_class = 'external_send'`).
- Access columns: `from_user_id`, `to_emails` and `proposal_id` stay unchangeable by the app role (#172); `summary` becomes changeable only through the definer function.

## Data model

No table. One migration `NNNN_outbound_mail_delivery.sql` (next free number at build; no drop, truncate or rename) holding the listing function, the redaction function and the `create or replace` of `proposals_guard_transition`, each function under its `-- owner: decisions` line, with execute revoked from `public` and granted to `mycrm_app`. RLS, grants and audit triggers on the touched tables are unchanged. Retention: outbox subject and body 30 days after `finished_at` and only once the summary is redacted; summary 30 days after the decision; undecided send proposals expire at 30 days; recipients and codes are kept (ADR-0012). Existing rows: older queued rows follow the same 7-day and 30-day rules on the first pass.

## Contracts

`packages/shared` is unchanged. `decisions/index.ts` exports `runDeliveryTick`, `deliverQueued`, `maintainOutbox` and the `GmailSender` type; `apps/api/package.json` gains `./decisions` and `./connections` exports so the worker can import them. Nothing in the extension or device API changes.

## Failure modes

- Scope check throws: row stays `queued`, nothing sent. Scope false: `failed` with `scope-missing`.
- Token or Gmail failure: `failed` with a code, never retried, never marked `sent`.
- Claim or the mark after a send fails (database): the row stays `sending` and is never resent; closed as `abandoned` after 7 days; the error is logged without mail text.
- Redaction or expiry statement fails: that workspace's pass stops, the workspace stays listed, text stays held (fail closed).
- The definer functions read past forced RLS only while their owner bypasses RLS (hosting gate #30). Each checks `rolsuper or rolbypassrls` for its owner first and raises 42501 otherwise: the listing error fails the tick and is logged with the job name (nothing sent, text held, never a silent empty list); the redaction error fails that workspace's pass.
- Google config missing or removed: the job still runs expiry, closing, redaction and purge; delivery is off with a start-up warning; queued rows close as `abandoned` after 7 days.
- Sender user deleted (`from_user_id` null): `failed` with `scope-missing`; the sender is never called.

## Alternatives

- Send inside the claim transaction: rejected; a rollback after the send would resend.
- Retry failed or `sending` rows: rejected; at-most-once beats at-least-once for outgoing mail.
- Let the app role update `summary` directly: rejected; summaries stay immutable except through the definer function.
- Purge outbox text on its own 30-day clock: rejected; it could outlive or precede the summary redaction.

## ADR impact

Follows ADR-0012 (proposed, #172) for every rule here, ADR-0005 (approval before send), ADR-0009 (refresh token read through `readRefreshToken`) and ADR-0010 (audit). No new ADR; the two trigger relaxations are for the owner to confirm with ADR-0012 (see NOTES.md).
