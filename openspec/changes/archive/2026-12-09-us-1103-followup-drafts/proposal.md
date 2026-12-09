Depends on: #188, #172
Touches: briefs, apps/api/src/capabilities/briefs/index.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/main.ts, packages/shared/src/index.ts

Story: US-1103
Feature: F-11
Implements #190

# Follow-up drafts in my tone, sent only through an approved proposal

## Why

US-1103: a member wants a follow-up written in seconds, in their own voice, and never sent without approval. The `followup-draft` task (mid tier) writes the draft from the deal's timeline and the member's sent-mail style. The member reads and may edit it; the text they submit becomes a `send-mail` proposal (#172), so it reaches the decision inbox. Nothing is sent until the delivery worker (#248) is built.

## What changes

- `POST /briefs/deals/:id/followup-draft` returns a draft (subject, body, recipient) and stores nothing.
- `POST /briefs/deals/:id/followup` takes the member's final subject and body and calls `proposeFollowUp`, which calls `proposeSendMail` for the deal's contact.
- `followUpTask` is the model task; `draftFollowUp` builds its input and calls the router; `getDealFollowUpContext` (records) reads the deal, its contact and recent notes.

## Out of scope

- UI, editing in the inbox, sending, replies in a thread, several recipients, attachments, scheduling.
- Learning style beyond the last 5 mails the member sent; per-member tone settings.
- The delivery worker (#248).
