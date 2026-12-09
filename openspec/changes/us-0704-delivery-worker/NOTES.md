# Notes

## Docs to update

- `docs/platform-notes.md`: add "`list_outbound_mail_workspaces` and `redact_decided_send_proposals` are security-definer functions like `list_sync_targets`: they read past forced RLS only while their owner bypasses RLS (hosting gate #30); each checks `rolsuper or rolbypassrls` for its owner and raises 42501 otherwise, so the `outbound-mail` tick logs the failure."
- `docs/decisions/0012-outbound-mail.md`: add that the proposals transition trigger lets only the definer redaction function change `summary`, and lets a pending send-mail proposal older than 30 days be rejected with reason `expired` and no `decided_by` (nothing else may be decided without `decided_by`).
- `docs/decisions/0012-outbound-mail.md`: a crash between Gmail accepting a mail and the `sent` mark leaves the row `sending`; it closes as `failed`/`abandoned` after 7 days although the mail may have left, and it must never be retried.
- `docs/architecture.md` (worker jobs): the `outbound-mail` job always runs maintenance; delivery runs only when Google config is set.
