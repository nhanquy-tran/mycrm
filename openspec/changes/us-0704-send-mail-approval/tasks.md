# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/decisions/send-mail.test.ts` (fake `MailSender`, fake injected scope and contact lookups): DEC-60, DEC-61, DEC-63, DEC-65 (mail text never reaches logs or errors).
- [ ] 1.2 `apps/api/src/capabilities/decisions/send-mail.db.test.ts` (real Postgres, app role, real approve path): DEC-62, DEC-64, DEC-65 (failed sends are recorded and not retried), DEC-66, DEC-67, DEC-68.
- [ ] 1.3 `apps/api/src/capabilities/decisions/gmail-sender.test.ts` (injected fetch): DEC-69.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_outbound_mail.sql` (next free number): table `outbound_mail` (status `awaiting` first, `queued_at`, `finished_at`) with its transition trigger; `public.mailbox_has_scope` (`-- owner: connections`); `public.list_outbound_mail_workspaces` and `public.redact_decided_send_proposals` (`-- owner: decisions`); all `security definer`, `set search_path = ''`, execute revoked from `public` and granted to `mycrm_app`; `create or replace` the proposals transition trigger function (as last written by #171; no drop) to allow only the redaction summary change.
- [ ] 2.2 Add an `outbound_mail` fixture to `packages/db/src/isolation.db.test.ts`.

## 3. Other capabilities

- [ ] 3.1 `connections`: `connectionHasScope` (calls `mailbox_has_scope`) and `GMAIL_SEND_SCOPE`; export both from `index.ts`.
- [ ] 3.2 `records`: `existingContactEmails`; export from `index.ts`.

## 4. Decisions (imports neither records nor connections)

- [ ] 4.1 `proposeSendMail` (proposal plus `awaiting` row), `sendMailHandler` (sender equals approver, scope, recipients, `awaiting -> queued`), `deliverQueued` (workspace list, close, send at most 20 per workspace, redact, then purge only redacted), `MailSender`, `GmailSender` (RFC 2047 subject), each taking the two lookups as injected dependencies; exports in `index.ts`; shared types.
- [ ] 4.2 In `apps/api/src/main.ts` register the handler with the real lookups; in `apps/worker/src/main.ts` add the `deliverQueued` job with the real lookups and sender.
