# Design

## Decisions

- `proposeSendMail(client, input)`: input is `{ fromUserId, to, subject, body, evidence }`. Order: validate (1 to 5 addresses, trimmed, lower-cased, deduplicated; subject 1 to 200 characters; body 1 to 20000; no CR or LF in subject or addresses; evidence as in #169), then the scope check, then the contact lookup (every address must match a contact, compared as `lower(btrim(email))`), then `admit` (class `external_send`, the caller's actor), then the proposal store. Result `{ ok: true, proposalId }` or `{ ok: false, error }` with error `invalid_request`, `scope_missing`, `recipient_not_contact`, `refused` or `unavailable` (any thrown database error; nothing stored). `run` from `admit` cannot happen for `external_send` (DEC-03); treat it as `propose`.
- Payload `{ kind: "send-mail", fromUserId, to, subject, body }` is data and never logged. The summary is `Send email to <addresses>`, with no subject or body. No dedupe key: a person decides each proposal.
- `sendMailHandler(client, proposal)` is registered with `registerHandler('external_send', ...)` and dispatches on `payload.kind` (unknown kind throws). It re-checks scope and contacts on the passed client: scope gone throws `StaleProposalError('scope-missing')`; a recipient no longer a contact throws `StaleProposalError('recipient-unknown')` (rejected with that reason, nothing queued). Otherwise `insert into outbound_mail ... on conflict (proposal_id) do nothing`. Reason codes use hyphens because #169 requires kebab-case; the function result for the same fault is `scope_missing`.
- `deliverQueued(pool, sender)`: at most 20 rows per pass, each in its own workspace transaction as actor `system`. Claim with `update outbound_mail set status='sending', attempts = attempts + 1 where id = (select id ... where status='queued' for update skip locked) returning *`, commit, call `sender.send`, then `update ... set status='sent', sent_at` or `status='failed', error_code` `where status='sending'`. A crash between claim and result leaves `sending`; code never retries it (at most once). The same pass nulls `subject` and `body` of rows sent or failed more than 30 days ago.
- `MailSender.send({ workspaceId, fromUserId, to, subject, body })` returns `{ ok: true }` or `{ ok: false, code }`; code is a short kebab string (`auth`, `provider`, `timeout`), never provider text. A throw is treated as `{ ok: false, code: 'timeout' }` for a network error and `provider` otherwise. `GmailSender` exchanges the stored refresh token (with the connections token reader) for an access token, then posts a base64url RFC 822 message to Gmail `users.messages.send`. Fetch is injected.
- The scope check (`connectionHasScope`) reads `mailbox_connections.scopes` for an `active` google row; no row, status `error` or a missing scope is false.
- The contact lookup (`existingContactEmails`) returns the subset that match a contact in the caller's workspace (RLS scopes it).
- The #169 handler contract holds: the handler writes only through the passed client.

## Wiring

Forms: None. No page, form or route is added; the inbox of #170 shows the proposal.
Navigation: None.

## Access

- Read: no API returns `outbound_mail`; the app role reads it inside workspace transactions through the RLS select policy.
- Write: only `decisions` inserts (inside approval) and updates (the worker); no delete grant.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`.
- Volume: the worker reads at most 20 rows per pass.
- Access columns: `workspace_id`, `proposal_id`, `from_user_id`, `to_emails`; the app role may update only `status`, `attempts`, `sent_at`, `error_code`, `subject` and `body` (blanking), so recipients cannot change after approval.

## Data model

- `-- owner: decisions` table `outbound_mail(id, workspace_id references workspaces on delete cascade, proposal_id uuid not null unique, from_user_id uuid references users on delete set null, to_emails text[] not null check (cardinality between 1 and 5), subject text, body text, status check in ('queued','sending','sent','failed') default 'queued', attempts int default 0, error_code text check kebab and at most 64, created_at, sent_at)`. `proposal_id` has a composite foreign key `(proposal_id, workspace_id)` to `proposals`; the migration adds a unique `(id, workspace_id)` on `proposals` if it is absent. ENABLE and FORCE RLS; select, insert and update policies for `mycrm_app`, no delete policy; grants `select, insert, update (status, attempts, sent_at, error_code, subject, body)`; audit trigger `audit_row_change('id', 'workspace_id')`; a transition trigger allowing only `queued -> sending -> sent` and `sending -> failed`; index `(created_at, id)` where `status = 'queued'`; an isolation-harness fixture. Migration `NNNN_outbound_mail.sql` takes the next free number at build time.
- Retention: `subject` and `body` become null 30 days after `sent` or `failed`; the rest stays with the workspace. Existing rows: none.

## Contracts

- `packages/shared`: the input and error types for send-mail. No `ProposalView` change. Other capabilities use `proposeSendMail`, `deliverQueued`, `MailSender` and `GmailSender` only through `decisions/index.ts`; decisions uses `connectionHasScope` and `existingContactEmails` only through the other capabilities' `index.ts`. Existing connections hold `gmail.readonly` and answer `scope_missing`. No extension or device API is touched.

## Failure modes

- Scope check or contact lookup fails (database): `unavailable`, nothing stored. A missing or unreadable scope is `scope_missing` (fail closed).
- Handler failure: the proposal stays `pending` (#169, 503 `handler_failed`); a stale case is rejected with a code and queues nothing.
- Provider or token failure in the worker: row `failed` with a code, not retried, no mail text recorded. A failure writing the result leaves `sending`, never resent.
- A rollback after the handler removes the outbox row, so nothing is sent.

## Alternatives

- Send inside the handler: rejected by the #169 handler contract; a rollback after a send leaves the mail out and the proposal pending.
- Allow any address once approved: rejected; the story is that mail goes only to people in the CRM, and a mistyped address must not leave the company.
- Retry failed sends automatically: rejected for now; a duplicate email is worse than a visible failure.

## ADR impact

Follows ADR-0005 (`external_send` capped at suggest, admission before the handler), ADR-0004 (evidence on the proposal), ADR-0009 (the refresh token stays encrypted, decrypted only by the connections token reader) and ADR-0010 (audit). Proposes ADR-0012 (outbound mail outbox, recipients, retention).
