# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/decisions/delivery.test.ts` (fake sender, scope check and pool): DEC-70 to DEC-72.
- [ ] 1.2 `apps/api/src/capabilities/decisions/gmail-sender.test.ts` (fake fetch): DEC-74.
- [ ] 1.3 `apps/api/src/capabilities/decisions/delivery.db.test.ts` (real Postgres, app role): DEC-73, DEC-75 to DEC-79.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_outbound_mail_delivery.sql` (next free number): listing function, redaction function, `create or replace` of `proposals_guard_transition`. No drop, truncate or rename.

## 3. Decisions

- [ ] 3.1 `deliverQueued`, `maintainOutbox`, `runDeliveryTick`, the Gmail `GmailSender` implementation and `encodeSubject`; export from `index.ts`.

## 4. Worker

- [ ] 4.1 `apps/api/package.json`: add `./decisions` and `./connections` exports.
- [ ] 4.2 `apps/worker/src/main.ts`: add the `outbound-mail` job (only when Google config is set), composing the token lookup and `connectionHasScope`.
