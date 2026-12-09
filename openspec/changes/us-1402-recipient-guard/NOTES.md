# Notes

## Follow-up
- #248 (delivery worker, spec PR 257) must list #218 in its `Depends on` line (this change defines `guardRecipients`). It may call the guard inside its claim transaction: the refusal audit row is written on a separate refusal pool and kept whether or not the claim commits, so its "commit, so the guard's refusal audit row is kept" reasoning should be dropped.
- Part (b) of #172 (delivery worker): its sender accepts only `VerifiedRecipients` and calls `guardRecipients` on the stored `to_emails` just before delivery. `VerifiedRecipients` is a compile-time brand that any caller can cast, so its scenario must prove the sender calls the guard (a spy or a refused stranger), not only that it accepts the type.
- Agent tokens (#191), MCP and REST sends call `guardRecipients` (with their actor) when built. The refusal audit row is committed on its own, so they need no commit-on-refusal rule.
- #190 (follow-up drafts) calls `proposeSendMail` with `to` only and maps `recipient_not_contact` to 409; nothing there changes.

## Docs to update
None.
