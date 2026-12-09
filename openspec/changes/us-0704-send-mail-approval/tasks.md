# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/decisions/send-mail.test.ts` (fake `MailSender`, fake scope and contact lookups): DEC-60 to DEC-63, DEC-65, DEC-68.
- [ ] 1.2 `apps/api/src/capabilities/decisions/send-mail.db.test.ts` (real Postgres, app role): DEC-64, DEC-66, DEC-67.
- [ ] 1.3 `apps/api/src/capabilities/decisions/gmail-sender.test.ts` (injected fetch): DEC-69.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_outbound_mail.sql` (next free number).
- [ ] 2.2 Add an `outbound_mail` fixture to `packages/db/src/isolation.db.test.ts`.

## 3. Other capabilities

- [ ] 3.1 `connections`: `connectionHasScope` and `GMAIL_SEND_SCOPE`; export both from `index.ts`.
- [ ] 3.2 `records`: `existingContactEmails`; export from `index.ts`.

## 4. Decisions

- [ ] 4.1 `proposeSendMail`, `sendMailHandler`, `deliverQueued`, `MailSender`, `GmailSender`; exports in `index.ts`; shared types.
- [ ] 4.2 Register the handler in `apps/api/src/main.ts`; add the `deliverQueued` job in `apps/worker/src/main.ts`.
