# Design

## Scope of this change

This change is part (a): propose, approve and queue. It adds the `outbound_mail` table, the scope-check function, `proposeSendMail`, `sendMailHandler`, `connectionHasScope` and `existingContactEmails`. Approval queues mail; **nothing is sent until part (b) is built** (follow-up issue: delivery worker). Part (b), with requirement IDs DEC-70 to DEC-79, adds only code and functions on top of this migration: the worker pass that claims and sends queued rows at most once, the Gmail sender (token exchange, RFC 822, RFC 2047 subject), closing rows of rejected proposals (`not-approved`) and stuck rows (`abandoned`), expiring pending send proposals after 30 days (rejected with `expired`), the summary redaction function with its `create or replace` of the proposals transition trigger function, and the 30-day purge of outbox text after the summary is redacted. This change keeps every column and status (b) needs, so (b) does not alter the table.

## Decisions

- Dependencies are injected. `decisions` imports neither `records` nor `connections` (records already imports decisions for `admit`, so a direct import would make an index cycle). The send-mail functions take a deps object with two lookups: has-scope `(client, userId, scope) => Promise<boolean>` and contact-emails `(client, emails) => Promise<string[]>`. `apps/api/src/main.ts` passes the real `connectionHasScope` (connections) and `existingContactEmails` (records); tests pass fakes.
- `proposeSendMail(client, input, deps)`: input is `{ fromUserId, to, subject, body, evidence }`. `fromUserId` is the member whose Gmail will send the mail. Order: validate (1 to 5 addresses, trimmed, lower-cased, deduplicated; subject 1 to 200 characters; body 1 to 20000; no CR or LF in subject or addresses; evidence as in #169; when the caller's actor is a person, `fromUserId` must be that person, otherwise `invalid_request`), then the scope check, then the contact lookup (every address must match a contact, compared as `lower(btrim(email))`), then `admit` (class `external_send`, the caller's actor), then, on the caller's transaction, the proposal and the outbox row. Result `{ ok: true, proposalId }` or `{ ok: false, error }` with error `invalid_request`, `scope_missing`, `recipient_not_contact`, `refused` or `unavailable` (any thrown database error; nothing stored). `run` from `admit` cannot happen for `external_send` (DEC-03); treat it as `propose`.
- Mail text lives only in `outbound_mail`. The code generates the outbox id, stores the proposal with payload `{ kind: "send-mail", outboxId }` (no mail text), then inserts the `outbound_mail` row with status `awaiting`, that id and the proposal id, holding sender, recipients, subject and body.
- Summary: what the approver reads in the inbox (#170 shows `summary` and the evidence quote, never the payload): `Send email to <addresses>`, a line break, `Subject: <subject>`, a line break, then the body's first 500 characters, followed by `…` when the body is longer. Bounded by the input limits. It holds mail text. Members and admins can read it through `GET /proposals` (#169); viewers cannot, because #169 refuses them at the route. The `proposals` RLS select policy does not stop viewers, so that route check is the only barrier, and any later route that reads proposals must keep it (owner to confirm "members and admins"). The summary never appears in logs, errors or the egress log (the audit trigger records column names only). No `ProposalView` change. No dedupe key: a person decides each proposal.
- `evidence_quote` is the source quote that led to the proposal (ADR-0004), not the outgoing mail; it follows #169's rules and is not part of the mail-text retention.
- Nobody sends as someone else. An AI or agent actor may propose mail from a member's mailbox, but only that member can approve it: the handler compares the outbox row's `from_user_id` with `decided_by` of the proposal row it receives (approve sets `decided_by` to the approver before it calls the handler, #169). A different approver, or a row without `decided_by`, throws `StaleProposalError('sender-not-approver')`.
- `sendMailHandler(deps)` returns the handler registered in `apps/api/src/main.ts` with `registerHandler('external_send', ...)`; it dispatches on `payload.kind` (unknown kind throws). On the passed client it reads the `awaiting` row by `payload.outboxId` and proposal id (missing: throw, stays pending), then in order: sender equals approver (else `sender-not-approver`), scope (else `scope-missing`), recipients still contacts (else `recipient-unknown`), each a `StaleProposalError` that queues nothing. Otherwise `update outbound_mail set status = 'queued', queued_at = now() where id = $1 and proposal_id = $2 and status = 'awaiting'`. Reason codes use hyphens because #169 requires kebab-case. Approval keeps the #169 path (evidence quote, savepoint, stale rejection); a stale rejection rolls the handler back, so the row stays `awaiting` until (b) closes it.
- Scope check: `connectionHasScope(client, userId, scope)` calls `public.mailbox_has_scope(workspace_id uuid, user_id uuid, scope text) returns boolean`. The approval and proposal transactions set only `app.workspace_id`, and `mailbox_connections` select also needs `app.user_id`, so a plain select would refuse every approval; setting `app.user_id` to the sender on the approver's client would widen access to another member's token row. The function is `security definer`, `set search_path = ''`, `stable`, `-- owner: connections`, execute revoked from `public` and granted to `mycrm_app`. It returns true only when the argument workspace equals `app.workspace_id`, the user is a member of that workspace, and an `active` google row holds the scope; it never returns the token or any other column. A function error is `unavailable` (fail closed). (b) reuses it in the worker.
- The contact lookup (`existingContactEmails`) returns the subset that match a contact in the caller's workspace (RLS scopes it). It is the only recipient check, so the full guard for every send path (#218) replaces this one injected call.
- The #169 handler contract holds: the handler writes only through the passed client; the outward effect happens only in the (b) worker, after commit.

## Wiring

Forms: None. No page, form or route is added; the inbox of #170 shows the proposal.
Navigation: None.

## Access

- Read: no API returns `outbound_mail`; the app role reads it inside workspace transactions through the RLS select policy. `mailbox_has_scope` returns a boolean only. The proposal summary is read by members and admins through `GET /proposals` (#169), not by viewers.
- Write: only `decisions` inserts (with the proposal) and updates (the handler here, the worker in (b)); no delete grant.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; `mailbox_has_scope` also acts only on `app.workspace_id`.
- Volume: one row per proposal; reads are by primary key. The (b) worker scans `proposals` for send rows to redact without a dedicated index; that scan is accepted at the current scale, and an index is added when it shows up.
- Access columns: `workspace_id`, `proposal_id`, `from_user_id`, `to_emails`; the app role may update only `status`, `attempts`, `queued_at`, `sent_at`, `finished_at`, `error_code`, `subject` and `body` (blanking), so the sender and recipients cannot change after the proposal.

## Data model

- `-- owner: decisions` table `outbound_mail(id, workspace_id references workspaces on delete cascade, proposal_id uuid not null unique, from_user_id uuid references users on delete set null, to_emails text[] not null check (cardinality between 1 and 5), subject text, body text, status check in ('awaiting','queued','sending','sent','failed') default 'awaiting', attempts int default 0, error_code text check kebab and at most 64, created_at, queued_at, sent_at, finished_at timestamptz)` with checks that `finished_at` is set exactly when status is `sent` or `failed`, and subject and body are not null while status is `awaiting`, `queued` or `sending`. `proposal_id` has a composite foreign key `(proposal_id, workspace_id)` to `proposals`; the migration adds a unique `(id, workspace_id)` on `proposals` if it is absent. ENABLE and FORCE RLS; select, insert and update policies for `mycrm_app`, no delete policy; grants `select, insert, update (status, attempts, queued_at, sent_at, finished_at, error_code, subject, body)`; audit trigger `audit_row_change('id', 'workspace_id')`; index `(workspace_id, queued_at, id)` where `status in ('queued','sending')`, index `(workspace_id)` where `status = 'awaiting'`, and index `(workspace_id, finished_at)` where `subject is not null or body is not null`; an isolation-harness fixture.
- Outbox transition trigger (complete here, so (b) does not change it): allows `awaiting -> queued`, `awaiting -> failed`, `queued -> sending`, `sending -> sent`, `sending -> failed` and `queued -> failed`. An update with `status` unchanged is allowed only when, on a `sent` or `failed` row, it only sets subject and body to null (purge), or, for every status, its only change is `from_user_id` going from non-null to null (the `on delete set null` action; foreign-key actions bypass column grants, and the app role has no grant on `from_user_id`). Every other update with status unchanged raises.
- Function `public.mailbox_has_scope` as in Decisions. Like `list_sync_targets`, it reads past forced RLS only while its owner bypasses RLS (hosting gate #30); if it does not, it sees no rows, so every scope check is false (fail closed).
- One migration `NNNN_outbound_mail.sql` takes the next free number at build time and holds the table and the function, each under its own `-- owner:` line, as `0018_capture_sync.sql` does. No drop, truncate or rename.
- Retention: this change stores mail text only in `awaiting` and `queued` rows and in pending or decided proposal summaries. The 30-day removal from both places, the closing of stuck rows and the 30-day expiry of undecided proposals are part (b); until (b) is built nothing is sent and nothing is removed. Sender id, recipient addresses, status, codes and times stay in the outbox with the workspace as the record of what was sent to whom (owner to confirm, see Lead decisions), and go when the workspace is deleted. Existing rows: none.

## Contracts

- `packages/shared`: the input and error types for send-mail. No `ProposalView` change. Other capabilities use `proposeSendMail` and `sendMailHandler` only through `decisions/index.ts`. `decisions` imports neither `records` nor `connections`; only `apps/api/src/main.ts` imports `connectionHasScope` and `existingContactEmails` from those capabilities' `index.ts` and injects them. Existing connections hold `gmail.readonly` and answer `scope_missing`. No extension or device API is touched.

## Failure modes

- Scope check or contact lookup fails (database): `unavailable`, nothing stored. A missing, unreadable or other-workspace scope is `scope_missing` (fail closed).
- Outbox insert fails after the proposal insert: the caller's transaction rolls back both (`unavailable`).
- Approver is not the sender: rejected `sender-not-approver`, nothing queued.
- Handler failure (including a missing outbox row): the proposal stays `pending` (#169, 503 `handler_failed`); a stale case is rejected with a code and queues nothing.
- A rollback after the handler returns the row to `awaiting`, so nothing is queued.
- No worker yet: queued rows wait; nothing leaves the company.

## Alternatives

- One change with the worker and the Gmail sender: rejected by the architect as too big for one build; split into (a) and (b).
- Send inside the handler: rejected by the #169 handler contract; a rollback after a send leaves the mail out and the proposal pending.
- Keep mail text in the proposal payload and write the outbox row at approval: rejected; the payload would keep the full mail after the outbox purge, and #169 gives no way to clear it.
- Allow any address once approved: rejected; mail goes only to people in the CRM, and a mistyped address must not leave the company.
- Set `app.user_id` to the sender for the scope check: rejected; it would let the approver's transaction read another member's connection row, token included.
- Import records and connections from decisions: rejected; it creates an index cycle with records.

## ADR impact

Follows ADR-0005 (`external_send` capped at suggest, admission before the handler, and only the mailbox owner approves a send), ADR-0004 (evidence on the proposal), ADR-0009 (the refresh token is not read here) and ADR-0010 (audit). Proposes ADR-0012 (outbound mail outbox, sender equals approver, recipients, 30-day text retention in outbox and summary, summary readable by members and admins); take the next free ADR number at build if 0012 is taken.

## Lead decisions

- Split: this change is part (a) (DEC-60 to DEC-63, DEC-66, DEC-67); part (b), the follow-up issue: delivery worker (DEC-70 to DEC-79), sends, closes, expires pending send proposals after 30 days (rejected with `expired`), redacts and purges.
- The approver must be the sender (`sender-not-approver`); a person proposing for someone else is `invalid_request`.
- `decisions` receives the contact lookup and the scope check by injection; the entry point wires the real ones.
- The proposal payload holds only the kind and the outbox id. The summary carries recipients, subject and a 500-character preview, readable by members and admins (not viewers) through the #169 route; owner to confirm.
- Recipient addresses are kept in the outbox after the purge as the record of what was sent to whom; erasing a contact does not remove them. Proposed in ADR-0012 for the owner to confirm before GDPR request tooling is built.
- The (b) scan of proposals for redaction runs without a dedicated index at the current scale.
