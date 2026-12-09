# ADR-0012: Outbound mail is a stored outbox row sent after commit

Status: proposed (spec-writer, #172)

## Decision
- An approved `send-mail` proposal writes one row in `outbound_mail` (owner `decisions`) on the approval's transaction. A worker sends it after commit through a `MailSender` interface. Nothing is sent inside the approval, so a rollback leaves no mail and a second approval cannot send twice.
- Nobody sends as someone else: the mail goes from the mailbox of the proposal's sender, and only that member can approve it. Any other approver rejects the proposal (`sender-not-approver`).
- Recipients are limited to addresses of existing contacts of the workspace, checked when proposed and again when approved. No cc, no bcc, at most 5 recipients.
- Gmail sends only when the sender's connection holds the `gmail.send` scope; otherwise nothing is stored for sending. The scope is checked through a security-definer function that returns a boolean only, so an approver's transaction never reads another member's connection row.
- Delivery is at most once: a row is claimed (`queued` to `sending`) before the call, and a row left in `sending` is never retried by code. The worker finds work through a security-definer function that returns workspace ids only, and sends at most 20 rows per workspace per pass.
- The approver reads what they approve: the proposal summary shows the recipients, the subject and the body's first 500 characters.
- Subject and body (and the summary that previews them) are personal data: they are never logged, never put in errors or the egress log.

## Retention
- Subject and body are set to null 30 days after the row finished (`finished_at`, set on `sent` and `failed`).
- Rows still `queued` or `sending` 7 days after creation are closed as `failed` (`abandoned`) and blanked at once; they are never sent late.
- The sender id, recipient addresses, status, codes and times stay with the workspace as the record of what was sent to whom (ADR-0010), and are deleted with the workspace. Erasing a contact does not remove its address from past sends; the proposal summary holds the same addresses. Changing this needs the owner's decision.
