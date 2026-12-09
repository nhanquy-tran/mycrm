## ADDED Requirements

### Requirement: DEC-60 A send-mail proposal is stored with evidence and no mail is sent
`proposeSendMail` SHALL call `admit` for class `external_send` and, when it answers `propose`, store one `pending` proposal whose payload holds only kind `send-mail` and the outbox id, whose summary shows the recipients, the subject and the body's first 500 characters (with `…` when longer), and the caller's evidence, plus one `awaiting` `outbound_mail` row holding the mail; it MUST NOT send anything. When `admit` refuses it MUST store nothing and return `refused`.

#### Scenario: DEC-60 a proposal is stored and nothing is sent
- **GIVEN** a connection with the send scope, a contact `ann@x.com` and the default `external_send` level
- **WHEN** `proposeSendMail` runs for `ann@x.com` with evidence and a 600-character body
- **THEN** one pending proposal exists with the evidence quote, a payload without subject or body, and a summary holding the address, the subject and the body's first 500 characters followed by `…`; one `awaiting` row holds the mail; with the level `off` it returns `refused` and nothing is stored (test: `apps/api/src/capabilities/decisions/send-mail.test.ts`)

### Requirement: DEC-61 Recipients must be existing contacts
`proposeSendMail` MUST return `recipient_not_contact` and store nothing when any recipient address is not the email of a contact in the workspace, compared trimmed and case-insensitively. It SHALL return `invalid_request` for zero or more than 5 recipients, a subject or address with a line break, a blank subject or body, or a person caller whose `fromUserId` is not their own user id.

#### Scenario: DEC-61 a non-contact or malformed request is refused
- **GIVEN** a contact `ann@x.com` and a contact with a null email
- **WHEN** `proposeSendMail` runs for `[ANN@x.com]`, for `[ann@x.com, bob@x.com]`, for a subject containing a line break, and as person P with another member's `fromUserId`
- **THEN** the first stores a proposal, the second returns `recipient_not_contact`, the third and fourth `invalid_request`, and the last three store nothing (test: `apps/api/src/capabilities/decisions/send-mail.test.ts`)

### Requirement: DEC-62 Without the gmail.send scope nothing is stored or sent
`proposeSendMail` SHALL return `scope_missing` and store nothing when the sender's connection is absent, in error or lacks `gmail.send`. The check MUST work in a transaction that sets only the workspace, through `mailbox_has_scope`, without reading the connection row as the approver. The handler MUST re-check on approval and, when the scope is gone, throw `StaleProposalError('scope-missing')`.

#### Scenario: DEC-62 a missing scope fails at proposal and at approval
- **GIVEN** a connection with only `gmail.readonly`, and another that had the send scope when proposed and lost it before approval
- **WHEN** `proposeSendMail` runs on the first, and the second proposal is approved
- **THEN** the first returns `scope_missing` with nothing stored, the second proposal ends `rejected` with reason `scope-missing` and its row stays `awaiting`, and a third proposal whose sender still holds the scope is approved by that sender through the real approve path and its row is `queued` (test: `apps/api/src/capabilities/decisions/send-mail.db.test.ts`)

### Requirement: DEC-63 Approval queues the mail and never sends it
`sendMailHandler` SHALL move the proposal's `awaiting` row to `queued` on the passed client, guarded by `status = 'awaiting'`, and MUST NOT send anything.

#### Scenario: DEC-63 approving queues one row and sends nothing
- **GIVEN** a pending send-mail proposal
- **WHEN** it is approved, approved again, and in another run the unit rolls back after the handler
- **THEN** one `queued` row exists after the first two, and the row is still `awaiting` after the rollback (test: `apps/api/src/capabilities/decisions/send-mail.test.ts`)

### Requirement: DEC-66 Approval re-checks the sender and the recipients
`sendMailHandler` MUST throw `StaleProposalError('sender-not-approver')` and queue nothing when the approver (`decided_by`) is not the outbox row's sender, so nobody sends from another member's mailbox. It MUST re-check the recipients on approval and, when any is no longer a contact, throw `StaleProposalError('recipient-unknown')` and queue nothing.

#### Scenario: DEC-66 another member cannot approve a send from my mailbox
- **GIVEN** a pending proposal made by an AI actor to send from member M's mailbox
- **WHEN** member N approves it
- **THEN** the answer is 409 `stale` with reason `sender-not-approver`, the proposal is `rejected` and its row is not `queued` (test: `apps/api/src/capabilities/decisions/send-mail.db.test.ts`)

#### Scenario: DEC-66 a deleted contact makes the approval stale
- **GIVEN** a pending proposal to `ann@x.com` and that contact then deleted
- **WHEN** the sender approves it
- **THEN** the answer is 409 `stale` with reason `recipient-unknown`, the proposal is `rejected` and its row is not `queued` (test: `apps/api/src/capabilities/decisions/send-mail.db.test.ts`)

### Requirement: DEC-67 Outbound mail is tenant-isolated and fixed by the database
`outbound_mail` SHALL have `workspace_id`, forced row-level security, an audit trigger, one row per proposal, a transition trigger as in the design (status moves forward only; a same-status update only blanks text on a finished row or nulls `from_user_id` on a user delete), and no delete grant; the app role MUST NOT change `to_emails`, `from_user_id` or `proposal_id`. `mailbox_has_scope` MUST return false for another workspace.

#### Scenario: DEC-67 isolation and guards hold
- **GIVEN** queued rows in workspaces A and B
- **WHEN** the app role reads as A, as B and with no workspace set, calls `mailbox_has_scope` as A for B's connected member, and tries to update `to_emails`, move `sent` back to `queued`, blank the body of a `queued` row, delete a row and insert a second row for one proposal, and the owner deletes a user who has a `queued` row
- **THEN** each workspace sees only its own rows, no workspace sees nothing, the function returns false, each attempted change is rejected, and the user delete succeeds with that row's `from_user_id` null and its status unchanged (test: `apps/api/src/capabilities/decisions/send-mail.db.test.ts`)
