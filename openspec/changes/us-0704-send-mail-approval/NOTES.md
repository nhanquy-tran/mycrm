# Notes

## Docs to update

- `docs/decisions/README.md`: add the row `| [0012](0012-outbound-mail.md) | Outbound mail is a stored outbox row sent after commit | proposed |` (0011 is also missing from the index; take the next free number if 0012 is taken).
- `docs/platform-notes.md`: add "Gmail send needs the `gmail.send` scope, a restricted scope; the owner adds it to the OAuth app before any send works."
- `docs/platform-notes.md`: add "`mailbox_has_scope` (#172) is a security-definer function like `list_sync_targets`: it reads past forced RLS only while its owner bypasses RLS (hosting gate #30); otherwise every scope check is false and no send proposal is stored."

## Follow-up

- Part (b), follow-up issue: delivery worker, IDs DEC-70 to DEC-79: worker pass with `list_outbound_mail_workspaces()`, at most 20 rows per workspace, claim-then-send at most once; the Gmail sender (RFC 822, RFC 2047 subject); `not-approved` and `abandoned` closes; 30-day expiry of undecided send proposals (rejected with `expired`); `redact_decided_send_proposals(interval)` with a `create or replace` of the proposals transition trigger function; the 30-day outbox purge only after the summary is redacted; the platform-notes line for its definer functions.
