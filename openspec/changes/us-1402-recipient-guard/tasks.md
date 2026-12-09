# Tasks

## 1. Tests first (titles start with the requirement ID)
- [ ] 1.1 `apps/api/src/capabilities/decisions/recipient-guard.test.ts` (fake lookup): SAF-10 to SAF-14, SAF-16, SAF-17.
- [ ] 1.2 `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts` (real Postgres, app role): SAF-15, SAF-18.

## 2. Code
- [ ] 2.1 `packages/shared/src/index.ts`: `VerifiedRecipients` and guard types.
- [ ] 2.2 `apps/api/src/capabilities/audit/index.ts`: export `recordRefusedSend`.
- [ ] 2.3 `apps/api/src/capabilities/decisions/recipient-guard.ts`: `parseMailbox`, `guardRecipients`; export from `index.ts`.
- [ ] 2.4 Replace the direct contact lookup in `proposeSendMail` and `sendMailHandler` (#172) with `guardRecipients`.
