Depends on: #172, #218
Touches: decisions, apps/api/src/capabilities/decisions/index.ts, apps/api/package.json, apps/worker/src/main.ts

Story: US-0704
Feature: F-07
Implements #248

# Delivery worker for approved mail: send through Gmail, redact after 30 days, expire stale proposals

## Why

US-0704 part (b). #172 stores, approves and queues mail but sends nothing. This change sends the queued mail from the sender's own Gmail, closes rows that will never be sent, and removes mail text 30 days after it is decided, as ADR-0012 (proposed) says.

## What changes

- `deliverQueued` sends up to 20 `queued` rows of one workspace through a `GmailSender`, claiming each row first so it is sent at most once; it re-checks the send scope, passes the stored recipients through the #218 recipient guard (guardRecipients) just before the sender, and marks `sent` or `failed` with a code.
- `maintainOutbox` per workspace: rejects pending send proposals older than 30 days (`expired`), closes rows of rejected proposals (`not-approved`) and rows queued or sending for 7 days (`abandoned`), redacts decided send-proposal summaries after 30 days, then clears outbox text only for rows whose proposal is redacted.
- `runDeliveryTick` lists workspaces with work (new definer function `list_outbound_mail_workspaces`), runs `maintainOutbox` and `deliverQueued` for each, and is registered as a worker job.
- One migration: the listing function, `redact_decided_send_proposals(interval)`, and a `create or replace` of the proposals transition trigger function. No table is created or altered.

## Out of scope

- Retry of a failed send, bounce handling, send quotas, cc, bcc, attachments, replies in a thread, Microsoft or IMAP senders.
- Any UI or route; asking for the `gmail.send` scope in the connect flow (owner action, build-plan restricted-scope risk).
- Redacting `evidence_quote` (source quote, not outgoing mail) and non-send proposals.
- Erasing recipient addresses from the outbox (ADR-0012, owner to confirm).
