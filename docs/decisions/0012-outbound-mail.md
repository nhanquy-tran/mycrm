# ADR-0012: Outbound mail is a stored outbox row sent after commit

Status: proposed (spec-writer, #172)

## Decision
- An approved `send-mail` proposal writes one row in `outbound_mail` (owner `decisions`) on the approval's transaction. A worker sends it after commit through a `MailSender` interface. Nothing is sent inside the approval, so a rollback leaves no mail and a second approval cannot send twice.
- Recipients are limited to addresses of existing contacts of the workspace, checked when proposed and again when approved. No cc, no bcc, at most 5 recipients.
- Gmail sends only when the sender's connection holds the `gmail.send` scope; otherwise nothing is stored for sending.
- Delivery is at most once: a row is claimed (`queued` to `sending`) before the call, and a row left in `sending` is never retried by code.
- Subject and body are personal data: they are never logged, never put in errors or the egress log. Retention: subject and body are set to null 30 days after `sent` or `failed`; the row stays for the record.
