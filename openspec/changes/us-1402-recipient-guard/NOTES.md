# Notes

## Follow-up
- Part (b) of #172 (delivery worker): its sender accepts only `VerifiedRecipients` and calls `guardRecipients` on the stored `to_emails` just before delivery. `VerifiedRecipients` is a compile-time brand that any caller can cast, so its scenario must prove the sender calls the guard (a spy or a refused stranger), not only that it accepts the type.
- Agent tokens (#191), MCP and REST sends call `guardRecipients` when built, and commit their transaction on a `recipient_not_contact` answer (422) so the refusal's audit row is kept; rolling back on a non-ok result loses it.

## Docs to update
None.
