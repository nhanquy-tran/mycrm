Depends on: #172
Touches: decisions, apps/api/src/capabilities/decisions/index.ts, apps/api/src/capabilities/audit/index.ts, apps/api/src/main.ts, packages/shared/src/index.ts

Story: US-1402
Feature: F-14
Implements #218

# Recipient guard: agents send only to known contacts, checked at the one place mail leaves

## Why

US-1402: an admin wants data never to reach strangers, whoever asks for the send (an inbox approval, an agent token, MCP or REST later). #172 checks contacts inside the send-mail proposal and handler with an injected lookup. This change puts that check in one function that every send path calls, widens it to Cc and Bcc, and records each refusal. ADR-0005 applies.

## What changes

- `guardRecipients` takes `{ to, cc, bcc }` as typed by the caller plus the required actor, reads the address inside `<...>` (or the bare address), lower-cases it, and requires every address to match a contact in the workspace. One stranger refuses the whole send with `recipient_not_contact`. It has no option, flag or role that skips the check.
- `parseMailbox` is the single address reader (display names are stripped; smuggled second addresses are refused). #172's own address validation in the send-mail proposal is dropped in its favour.
- A success returns `VerifiedRecipients` (a branded type from `packages/shared`); the sender of part (b) accepts only that type, so mail cannot leave without the guard.
- A refusal writes one audit row through `recordRefusedSend` (exported by `audit`) in its own committed transaction on a small dedicated pool, so the row stays when the caller rolls back and a caller holding a transaction cannot deadlock the main pool; it holds no address text.
- `proposeSendMail` and `sendMailHandler` (#172) call `guardRecipients` instead of calling the contact lookup directly. The proposal stores only the verified addresses in the outbox `to_emails`, and approval re-checks those stored addresses through the guard.

## Out of scope

- The delivery worker and Gmail sender (part (b) of #172): it calls `guardRecipients` just before delivery; its own change adds that scenario.
- Storing Cc and Bcc in `outbound_mail`, agent tokens, MCP and REST routes (they call the guard when built).
- Allow-lists of domains, an owner override, per-contact opt-outs.
