# Notes

## Docs to update

- `docs/platform-notes.md`: add "`list_outbound_mail_workspaces` and `redact_decided_send_proposals` are security-definer functions like `list_sync_targets`: they read past forced RLS only while their owner bypasses RLS (hosting gate #30); otherwise nothing is listed, redacted or sent."
- `docs/decisions/0012-outbound-mail.md`: add that the proposals transition trigger lets only the definer redaction function change `summary`, and lets a pending proposal be rejected with reason `expired` and no `decided_by`.
