# Tasks

## 1. Tests first (titles start with the requirement ID)

- [x] 1.1 `apps/api/src/capabilities/decisions/delivery.test.ts` (fake sender, scope check and pool): DEC-70 to DEC-72.
- [x] 1.2 `apps/api/src/capabilities/decisions/gmail-sender.test.ts` (fake fetch): DEC-74.
- [x] 1.3 `apps/api/src/capabilities/decisions/delivery.db.test.ts` (real Postgres, app role): DEC-73, DEC-75 to DEC-79.

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_outbound_mail_delivery.sql` (next free number): listing function and redaction function (each with the owner bypass check raising 42501), `create or replace` of `proposals_guard_transition` copied from `0035_proposal_undo.sql` plus the two relaxations, and a comment naming the planned partial index. No drop, truncate or rename.

## 3. Decisions

- [x] 3.1 `deliverQueued`, `maintainOutbox`, `runDeliveryTick`, the Gmail `GmailSender` implementation and `encodeSubject`; export from `index.ts`.

## 4. Worker

- [x] 4.1 `apps/api/package.json`: add `./decisions` and `./connections` exports (and `./audit` for the refusal audit).
- [x] 4.2 `apps/worker/src/main.ts`: always add the `outbound-mail` job; build the sender (token lookup, `connectionHasScope` and the #172 contact lookup for the #218 guard) only when Google config is set, otherwise pass no sender and log the delivery-disabled warning.
