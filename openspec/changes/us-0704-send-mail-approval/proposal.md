Depends on: #169, #171, #72
Touches: decisions, packages/db/migrations, apps/api/src/capabilities/decisions/index.ts, apps/api/src/capabilities/connections/index.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/main.ts, packages/shared/src/index.ts

Story: US-0704
Feature: F-07
Implements #172

# External sends need approval: send-mail action class with recipients limited to contacts

## Why

US-0704: an admin wants nothing to leave the company without a person. `external_send` already never exceeds `suggest` (DEC-03). This item adds the one send-mail action: it is proposed, a person approves it in the inbox (#169), and only then is it queued, and only to existing contacts. This is part (a); nothing is sent until part (b), the follow-up issue: delivery worker, is built.

## What changes

- `proposeSendMail` checks recipients and scope, calls `admit`, and stores a `send-mail` proposal with evidence plus an `awaiting` outbox row that alone holds the mail text.
- `sendMailHandler` (the `external_send` handler, `payload.kind = 'send-mail'`, registered at start-up) checks that the approver is the sender, re-checks scope and recipients, then moves the outbox row to `queued`; it sends nothing.
- `connections` exports a scope check (backed by a narrow security-definer function) and the send scope constant; `records` exports a contact-email lookup. Both are injected into decisions by the api entry point, so decisions imports neither.
- Table `outbound_mail` with every status and column the follow-up needs, and a proposed ADR-0012.

## Out of scope

- UI, composing mail, a full-body view in the inbox (the summary shows the subject and the first 500 characters), a route to create a proposal, cc or bcc, attachments, replies in a thread.
- Asking for the `gmail.send` scope in the connect flow: the owner must add it to the OAuth app first (build-plan restricted-scope risk); until then every proposal answers `scope_missing`.
- Follow-up issue: delivery worker (part (b), DEC-70 to DEC-79): sending queued rows, the Gmail sender, closing stuck and rejected rows, expiring undecided send proposals after 30 days, summary redaction and the outbox purge.
- Retry of a failed send, bounce handling, send quotas.
- Microsoft or IMAP senders.
