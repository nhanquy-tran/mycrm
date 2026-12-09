# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/decisions/send-mail.test.ts` (fake injected scope and contact lookups): DEC-60, DEC-61, DEC-63.
- [ ] 1.2 `apps/api/src/capabilities/decisions/send-mail.db.test.ts` (real Postgres, app role, real approve path): DEC-62, DEC-66, DEC-67.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_outbound_mail.sql` (next free number): table `outbound_mail` with every status (`awaiting`, `queued`, `sending`, `sent`, `failed`) and column (`queued_at`, `sent_at`, `finished_at`, `attempts`, `error_code`), its complete transition trigger, and `public.mailbox_has_scope` (`-- owner: connections`, `security definer`, `set search_path = ''`, execute revoked from `public` and granted to `mycrm_app`). No drop, truncate or rename.
- [ ] 2.2 Add an `outbound_mail` fixture to `packages/db/src/isolation.db.test.ts`.

## 3. Other capabilities

- [ ] 3.1 `connections`: `connectionHasScope` (calls `mailbox_has_scope`) and `GMAIL_SEND_SCOPE`; export both from `index.ts`.
- [ ] 3.2 `records`: `existingContactEmails`; export from `index.ts`.

## 4. Decisions (imports neither records nor connections)

- [ ] 4.1 `proposeSendMail` (proposal plus `awaiting` row) and `sendMailHandler` (sender equals approver, scope, recipients, `awaiting -> queued`), both taking the two lookups as injected dependencies; exports in `index.ts`; shared types.
- [ ] 4.2 In `apps/api/src/main.ts` register the handler with the real lookups.
