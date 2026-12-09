# ADR-0012: Outbound mail is a stored outbox row sent after commit

Status: accepted (owner, 2026-12-10; proposed by the spec writer, #172)

## Decision
- A `send-mail` proposal stores the mail in one `outbound_mail` row (owner `decisions`, status `awaiting`); the proposal payload holds only the kind and that row's id. Approval moves the row to `queued` on the approval's transaction. A worker sends it after commit through a `MailSender` interface. Nothing is sent inside the approval, so a rollback leaves no mail and a second approval cannot send twice.
- Nobody sends as someone else: the mail goes from the mailbox of the proposal's sender, and only that member can approve it. Any other approver rejects the proposal (`sender-not-approver`).
- Recipients are limited to addresses of existing contacts of the workspace, checked when proposed and again when approved. No cc, no bcc, at most 5 recipients.
- Gmail sends only when the sender's connection holds the `gmail.send` scope; otherwise nothing is stored for sending. The scope is checked through a security-definer function that returns a boolean only, so an approver's transaction never reads another member's connection row.
- Delivery is at most once: a row is claimed (`queued` to `sending`) before the call, and a row left in `sending` is never retried by code. The worker finds work through a security-definer function that returns workspace ids only, and sends at most 20 rows per workspace per pass.
- The approver reads what they approve: the proposal summary shows the recipients, the subject and the body's first 500 characters. Members and admins can read the summary through `GET /proposals` (#169); viewers cannot, because the route refuses them. The database select policy does not stop viewers, so the route is the only barrier, and every later route that reads proposals must keep it (owner confirmed "members and admins", 2026-12-10).
- Subject and body (and the summary that previews them) are personal data: they are never logged, never put in errors or the egress log.

## Retention
- Built in two parts: #172 proposes, approves and queues; the follow-up delivery worker sends, closes, expires, redacts and purges.
- Mail text lives 30 days in two places, then is removed, the outbox text only after the summary is redacted so neither copy outlives the other: the outbox subject and body (nulled 30 days after `finished_at`), and the proposal summary (replaced by a fixed text 30 days after the decision by the decisions-owned function `redact_decided_send_proposals`). The proposal payload never holds mail text. A send proposal nobody decides is rejected with `expired` after 30 days, so its text follows the same rule. `evidence_quote` is the source quote that led to the proposal, not the outgoing mail, and follows ADR-0004 and #169.
- Rows of rejected proposals close as `not-approved`; rows still `queued` or `sending` 7 days after approval close as `abandoned` and are never sent late. A row that closes as `abandoned` from `sending` may still have been delivered, so it is never retried.
- Recipients (owner confirmed, 2026-12-10): the sender id, recipient addresses, status, codes and times stay in the outbox with the workspace as the record of what was sent to whom (ADR-0010), and are deleted with the workspace. Erasing a contact does not remove its address from past sends. GDPR request tooling must keep this or reopen the ADR; nulling them instead needs the `to_emails` check relaxed for finished rows.
