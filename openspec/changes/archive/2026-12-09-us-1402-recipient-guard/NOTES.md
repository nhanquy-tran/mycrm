# Notes

## Summary
- `decisions/recipient-guard.ts`: `parseMailbox` (single address reader; CR/LF checked before trim) and `guardRecipients` (actor, parse, workspace, lookup, compare, refusal write; fails closed).
- `audit/index.ts`: `recordRefusedSend` inserts one `send_guard` audit row in its own committed `withWorkspace` transaction.
- `send-mail.ts`: `proposeSendMail` rejects extra keys, drops its own address checks, stores `to_emails` only from the guard result; `sendMailHandler` guards the stored addresses with the approver as actor (`recipient_not_contact` is stale, other errors leave the proposal pending).
- `packages/db`: `createPool` takes optional `max` and `connectionTimeoutMillis`; `main.ts` builds a 2-connection, 2-second refusal pool for `recordRefusedSend`.
- Verification: SAF-10 to SAF-14 and SAF-16 in `recipient-guard.test.ts`; SAF-15, SAF-17 to SAF-19 in `recipient-guard.db.test.ts`. `npm run check` and `npm run build` pass.

## Deviations
- Task 2.6 says to close the refusal pool on shutdown with the main pool, but `main.ts` has no shutdown handler and never closes the main pool, so there was nothing to hook into. Not added.
- `pack-gates.sh` and `module-check.mjs` were blocked by the shell approval, so neither ran. New imports go through capability `index.ts` files only.

## Follow-up
- #248 (delivery worker, spec PR 257) must list #218 in its `Depends on` line (this change defines `guardRecipients`). It may call the guard inside its claim transaction: the refusal audit row is written on a separate refusal pool and kept whether or not the claim commits, so its "commit, so the guard's refusal audit row is kept" reasoning should be dropped.
- Part (b) of #172 (delivery worker): its sender accepts only `VerifiedRecipients` and calls `guardRecipients` on the stored `to_emails` just before delivery. `VerifiedRecipients` is a compile-time brand that any caller can cast, so its scenario must prove the sender calls the guard (a spy or a refused stranger), not only that it accepts the type.
- Agent tokens (#191), MCP and REST sends call `guardRecipients` (with their actor) when built. The refusal audit row is committed on its own, so they need no commit-on-refusal rule.
- #190 (follow-up drafts) calls `proposeSendMail` with `to` only and maps `recipient_not_contact` to 409; nothing there changes.

## Docs to update
None.
