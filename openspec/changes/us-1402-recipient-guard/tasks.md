# Tasks

## 1. Tests first (titles start with the requirement ID)
- [ ] 1.1 `apps/api/src/capabilities/decisions/recipient-guard.test.ts` (fake lookup): SAF-10 to SAF-14, SAF-16.
- [ ] 1.2 `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts` (real Postgres, app role): SAF-15, SAF-17, SAF-18.

## 2. Code
- [ ] 2.1 `packages/shared/src/index.ts`: `VerifiedRecipients` and guard types.
- [ ] 2.2 `apps/api/src/capabilities/audit/index.ts`: export `recordRefusedSend`.
- [ ] 2.3 `apps/api/src/capabilities/decisions/recipient-guard.ts`: `parseMailbox`, `guardRecipients`; export from `index.ts`.
- [ ] 2.4 `proposeSendMail` (#172): remove its own address validation, call `guardRecipients` with the `to` list in place of the direct contact lookup, and write `to_emails` only from the returned `VerifiedRecipients`; reject `cc`, `bcc` and any other extra key as `invalid_request`.
- [ ] 2.5 `sendMailHandler` (#172): pass the stored `to_emails` of the `awaiting` row to `guardRecipients` in place of the direct contact lookup; a refusal throws `StaleProposalError('recipient-unknown')`.
