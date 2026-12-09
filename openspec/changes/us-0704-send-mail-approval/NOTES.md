# Notes

## Docs to update

- `docs/decisions/README.md`: add the row `| [0012](0012-outbound-mail.md) | Outbound mail is a stored outbox row sent after commit | proposed |` (0011 is also missing from the index; take the next free number if 0012 is taken).
- `docs/platform-notes.md`: add "Gmail send needs the `gmail.send` scope, a restricted scope; the owner adds it to the OAuth app before any send works."
- `docs/platform-notes.md`: add "`mailbox_has_scope`, `list_outbound_mail_workspaces` and `redact_decided_send_proposals` (#172) are security-definer functions like `list_sync_targets`: they act past forced RLS only while their owner bypasses RLS (hosting gate #30); otherwise every scope check is false, nothing is sent and no proposal summary is redacted."
