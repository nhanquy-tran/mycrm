# Design

## Decisions

- `proposeSendMail(client, input)`: input is `{ fromUserId, to, subject, body, evidence }`. `fromUserId` is the member whose Gmail sends the mail. Order: validate (1 to 5 addresses, trimmed, lower-cased, deduplicated; subject 1 to 200 characters; body 1 to 20000; no CR or LF in subject or addresses; evidence as in #169; when the caller's actor is a person, `fromUserId` must be that person, otherwise `invalid_request`), then the scope check, then the contact lookup (every address must match a contact, compared as `lower(btrim(email))`), then `admit` (class `external_send`, the caller's actor), then the proposal store. Result `{ ok: true, proposalId }` or `{ ok: false, error }` with error `invalid_request`, `scope_missing`, `recipient_not_contact`, `refused` or `unavailable` (any thrown database error; nothing stored). `run` from `admit` cannot happen for `external_send` (DEC-03); treat it as `propose`.
- Nobody sends as someone else. An AI or agent actor may propose mail from a member's mailbox, but only that member can approve it: the handler compares `payload.fromUserId` with `decided_by` of the proposal row it receives (approve sets `decided_by` to the approver before it calls the handler, #169). A different approver, or a row without `decided_by`, throws `StaleProposalError('sender-not-approver')`: the proposal is rejected with that reason and nothing is queued. The worker sends from the row's stored `from_user_id`, which the app role cannot change.
- Payload `{ kind: "send-mail", fromUserId, to, subject, body }` is data and never logged. The summary is what the approver reads in the inbox (#170 shows `summary` and the evidence quote, never the payload): `Send email to <addresses>`, a line break, `Subject: <subject>`, a line break, then the body's first 500 characters, followed by `…` when the body is longer. It is bounded by the input limits (5 addresses, 200-character subject, 500-character preview). Like the payload, the summary holds mail text: it is returned only to workspace members through the #169 proposal view and never appears in logs, errors or the egress log (the audit trigger records column names only). No `ProposalView` change. No dedupe key: a person decides each proposal.
- `sendMailHandler(client, proposal)` is registered with `registerHandler('external_send', ...)` and dispatches on `payload.kind` (unknown kind throws). On the passed client, in this order: sender equals approver (else `sender-not-approver`), scope (else `scope-missing`), recipients still contacts (else `recipient-unknown`), each a `StaleProposalError` that queues nothing. Otherwise `insert into outbound_mail ... on conflict (proposal_id) do nothing`. Reason codes use hyphens because #169 requires kebab-case; the function result for the same fault is `scope_missing`. Approval of `external_send` keeps the #169 path (evidence quote, savepoint, stale rejection).
- Scope check: `connectionHasScope(client, userId, scope)` calls the database function `public.mailbox_has_scope(workspace_id, user_id, scope)` and returns its boolean. The approval and proposal transactions set only `app.workspace_id`, and `mailbox_connections` select also needs `app.user_id`, so a plain select would see no row and refuse every approval. Setting `app.user_id` to the sender on the approver's client would widen access to another member's token row, so the function is used instead: `security definer`, `set search_path = ''`, `stable`, `-- owner: connections`, execute revoked from `public` and granted to `mycrm_app`. It returns true only when the argument workspace equals `app.workspace_id`, the user is a member of that workspace, and an `active` google row holds the scope; it never returns the token or any other column. Any other case, including a function error, is false or `unavailable` (fail closed).
- The contact lookup (`existingContactEmails`) returns the subset that match a contact in the caller's workspace (RLS scopes it). It is the only recipient check, so the full guard for every send path (#218) replaces this one call.
- Worker pass `deliverQueued(pool, sender)`: as actor `system`, it calls `public.list_outbound_mail_workspaces()` (`security definer`, `set search_path = ''`, `-- owner: decisions`, execute only for `mycrm_app`; returns distinct workspace ids only, for rows `queued` or `sending`, or finished with mail text still stored), because forced RLS hides every row from a worker with no workspace set. For each workspace, inside the workspace transaction helper:
  1. Abandon: rows `queued` or `sending` created more than 7 days ago become `failed` with `error_code = 'abandoned'`, `finished_at = now()`, and null subject and body. A late mail is not sent days after approval.
  2. Send at most 20 rows per workspace per pass, oldest first, so one busy workspace cannot starve the others. Each row is claimed in its own transaction: `update outbound_mail set status='sending', attempts = attempts + 1 where id = (select id ... where status='queued' order by created_at, id limit 1 for update skip locked) returning *`, commit. A claimed row with a null `from_user_id` is set `failed` with `sender-removed`; a claimed row whose sender no longer has the scope (the same function, which also checks membership) is set `failed` with `scope-missing`; neither calls the sender. Otherwise call `sender.send`, then `update ... set status='sent', sent_at = now(), finished_at = now()` or `status='failed', error_code, finished_at = now()` `where status='sending'`. A crash between claim and result leaves `sending`; code never resends it (at most once), and step 1 later closes it as `abandoned`.
  3. Purge: rows `sent` or `failed` with `finished_at` more than 30 days ago get null subject and body.
- `MailSender.send({ workspaceId, fromUserId, to, subject, body })` takes a non-null `fromUserId` and returns `{ ok: true }` or `{ ok: false, code }`; code is a short kebab string (`auth`, `provider`, `timeout`), never provider text. A throw is treated as `{ ok: false, code: 'timeout' }` for a network error and `provider` otherwise. `GmailSender` reads the stored refresh token with the connections token reader (worker client, workspace and sender as user, actor `system`), exchanges it for an access token and posts a base64url RFC 822 message to Gmail `users.messages.send`. Fetch is injected; no Google client library.
- The #169 handler contract holds: the handler writes only through the passed client; the outward effect happens only in the worker, after commit.

## Wiring

Forms: None. No page, form or route is added; the inbox of #170 shows the proposal.
Navigation: None.

## Access

- Read: no API returns `outbound_mail`; the app role reads it inside workspace transactions through the RLS select policy. The two definer functions return a boolean and workspace ids only.
- Write: only `decisions` inserts (inside approval) and updates (the worker); no delete grant.
- Filter: `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`; `mailbox_has_scope` also refuses any workspace other than `app.workspace_id`.
- Volume: the worker reads at most 20 rows per workspace per pass; the workspace list is distinct ids.
- Access columns: `workspace_id`, `proposal_id`, `from_user_id`, `to_emails`; the app role may update only `status`, `attempts`, `sent_at`, `finished_at`, `error_code`, `subject` and `body` (blanking), so the sender and recipients cannot change after approval.

## Data model

- `-- owner: decisions` table `outbound_mail(id, workspace_id references workspaces on delete cascade, proposal_id uuid not null unique, from_user_id uuid references users on delete set null, to_emails text[] not null check (cardinality between 1 and 5), subject text, body text, status check in ('queued','sending','sent','failed') default 'queued', attempts int default 0, error_code text check kebab and at most 64, created_at, sent_at, finished_at timestamptz)` with a check that `finished_at` is set exactly when status is `sent` or `failed`. `proposal_id` has a composite foreign key `(proposal_id, workspace_id)` to `proposals`; the migration adds a unique `(id, workspace_id)` on `proposals` if it is absent. ENABLE and FORCE RLS; select, insert and update policies for `mycrm_app`, no delete policy; grants `select, insert, update (status, attempts, sent_at, finished_at, error_code, subject, body)`; audit trigger `audit_row_change('id', 'workspace_id')`; index `(workspace_id, created_at, id)` where `status in ('queued','sending')` and index `(workspace_id, finished_at)` where `subject is not null or body is not null`, so the workspace list and the purge do not scan finished rows; an isolation-harness fixture.
- Transition trigger: allows `queued -> sending`, `sending -> sent`, `sending -> failed` and `queued -> failed` (abandoned or sender removed). An update with `status` unchanged is allowed only in two cases: on a `sent` or `failed` row it only sets subject and body to null (purge), or, for every status, its only change is `from_user_id` going from non-null to null (the `on delete set null` action when an account is deleted; foreign-key actions bypass column grants, and the app role still has no grant on `from_user_id`). Every other update with status unchanged raises.
- Functions: `public.mailbox_has_scope(uuid, uuid, text) returns boolean` (`-- owner: connections`) and `public.list_outbound_mail_workspaces() returns setof uuid` (`-- owner: decisions`), both hardened as in Decisions. Like `list_sync_targets`, they read past forced RLS only while their owner bypasses RLS (hosting gate #30); if it does not, they see no rows, so every scope check is false and nothing is sent (fail closed).
- One migration `NNNN_outbound_mail.sql` takes the next free number at build time and holds the table and both functions, each object under its own `-- owner:` line, as `0018_capture_sync.sql` does.
- Retention: subject and body become null 30 days after `finished_at`; `queued` and `sending` rows older than 7 days become `failed` (`abandoned`) and are blanked at once. Sender id, recipient addresses, status, codes and times stay with the workspace as the record of what was sent to whom (see Lead decisions), and go when the workspace is deleted. Existing rows: none.

## Contracts

- `packages/shared`: the input and error types for send-mail. No `ProposalView` change. Other capabilities use `proposeSendMail`, `deliverQueued`, `MailSender` and `GmailSender` only through `decisions/index.ts`; decisions uses `connectionHasScope` and `existingContactEmails` only through the other capabilities' `index.ts`. Existing connections hold `gmail.readonly` and answer `scope_missing`. No extension or device API is touched.

## Failure modes

- Scope check or contact lookup fails (database): `unavailable`, nothing stored. A missing, unreadable or other-workspace scope is `scope_missing` (fail closed).
- Approver is not the sender: rejected `sender-not-approver`, nothing queued.
- Handler failure: the proposal stays `pending` (#169, 503 `handler_failed`); a stale case is rejected with a code and queues nothing.
- Worker: the workspace list fails, so the pass sends nothing and retries next pass. Sender removed or scope gone: row `failed` without a call. Provider or token failure: row `failed` with a code, not retried, no mail text recorded. A failure writing the result leaves `sending`, never resent, closed as `abandoned` after 7 days.
- A rollback after the handler removes the outbox row, so nothing is sent.

## Alternatives

- Send inside the handler: rejected by the #169 handler contract; a rollback after a send leaves the mail out and the proposal pending.
- Allow any address once approved: rejected; the story is that mail goes only to people in the CRM, and a mistyped address must not leave the company.
- Set `app.user_id` to the sender for the scope check: rejected; it would let the approver's transaction read another member's connection row, token included.
- Retry failed sends automatically: rejected for now; a duplicate email is worse than a visible failure.

## ADR impact

Follows ADR-0005 (`external_send` capped at suggest, admission before the handler, and only the mailbox owner approves a send), ADR-0004 (evidence on the proposal), ADR-0009 (the refresh token stays encrypted, decrypted only by the connections token reader in the worker) and ADR-0010 (audit). Proposes ADR-0012 (outbound mail outbox, sender equals approver, recipients, retention); take the next free ADR number at build if 0012 is taken.

## Lead decisions

- The approver must be the sender (`sender-not-approver`); a person proposing for someone else is `invalid_request`. Safest reading of "nothing leaves without a person": the person is the mailbox owner.
- Recipient addresses are kept after the 30-day purge as the record of what was sent to whom (ADR-0010), and the proposal summary already holds them under #169; erasing a contact does not remove them. An owner may later choose to null them at purge; that needs the `to_emails` cardinality check relaxed for finished rows.
- `queued` or `sending` rows older than 7 days are closed as `abandoned` rather than sent late.
- The approver sees the subject and the first 500 characters of the body in the proposal summary, not a separate preview field, so #169's proposal view does not change. A full-body view in the inbox is out of scope.
- The owner should confirm that keeping recipient addresses is acceptable before GDPR request tooling (feature map) is built.
