# Tasks

## 1. Tests first (titles start with the requirement ID)
- [x] 1.1 `apps/api/src/capabilities/decisions/recipient-guard.test.ts` (fake lookup): SAF-10 to SAF-14, SAF-16.
- [x] 1.2 `apps/api/src/capabilities/decisions/recipient-guard.db.test.ts` (real Postgres, app role): SAF-15, SAF-17, SAF-18, SAF-19.

## 2. Code
- [x] 2.1 `packages/shared/src/index.ts`: `VerifiedRecipients` and guard types.
- [x] 2.2 `apps/api/src/capabilities/audit/index.ts`: export `recordRefusedSend(pool, workspaceId, actor, reason)`, one insert in its own `withWorkspace` transaction.
- [x] 2.3 `apps/api/src/capabilities/decisions/recipient-guard.ts`: `parseMailbox`, `guardRecipients` (required actor, workspace read from the client, injected lookup and refusal writer); export from `index.ts`.
- [x] 2.4 `proposeSendMail` (#172): remove its own address validation, call `guardRecipients` with the `to` list in place of the direct contact lookup, and write `to_emails` only from the returned `VerifiedRecipients`; reject `cc`, `bcc` and any other extra key as `invalid_request`.
- [x] 2.5 `sendMailHandler` (#172): pass the stored `to_emails` of the `awaiting` row to `guardRecipients` in place of the direct contact lookup; `recipient_not_contact` throws `StaleProposalError('recipient-unknown')`; `unavailable` and `invalid_request` throw a plain error (proposal stays pending). Pass the approver as the actor.
- [x] 2.6 `apps/api/src/main.ts`: create the refusal pool (at most 2 connections, 2-second connect timeout) and inject `recordRefusedSend` bound to it into the send-mail deps, next to the contact lookup; close it on shutdown with the main pool.
