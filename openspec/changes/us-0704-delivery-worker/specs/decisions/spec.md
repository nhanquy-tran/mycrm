## ADDED Requirements

### Requirement: DEC-70 Queued mail is sent from the sender's Gmail and marked sent
`deliverQueued` SHALL pass each claimed `queued` `outbound_mail` row's stored `to_emails` through the #218 recipient guard (guardRecipients) just before the sender, send the guard's verified recipients through the `GmailSender` for its sender and, on success, set `sent`, `sent_at` and `finished_at`. It MUST claim the row (`queued` to `sending`, guarded by `status = 'queued'`) in a committed transaction before calling the sender.

#### Scenario: DEC-70 a queued row is sent once and marked sent
- **GIVEN** one `queued` row and a sender that succeeds
- **WHEN** `deliverQueued` runs twice
- **THEN** the guard is called once with the row's `to_emails` before the sender, the sender is called once with the guard's verified recipients and the row's subject and body, and the row is `sent` with `sent_at` and `finished_at` set (test: `apps/api/src/capabilities/decisions/delivery.test.ts`)

### Requirement: DEC-71 A pass sends at most 20 rows per workspace and survives a failing workspace
`runDeliveryTick` SHALL take workspaces from `list_outbound_mail_workspaces()`, and `deliverQueued` SHALL send at most 20 rows per workspace per pass in `(queued_at, id)` order. An error in one workspace MUST NOT stop the others and MUST NOT log mail text. With no sender configured, `runDeliveryTick` SHALL still run `maintainOutbox` for every listed workspace and send nothing.

#### Scenario: DEC-71 the cap holds and one workspace's error does not stop the others
- **GIVEN** 25 queued rows in workspace A, one queued row in workspace B, and a pass for A that throws unexpectedly
- **WHEN** `runDeliveryTick` runs, then `deliverQueued` runs for A alone with a working sender, then `runDeliveryTick` runs with no sender
- **THEN** B's row is sent, the logged error holds the workspace id but no subject or body, the A-only pass handles exactly 20 rows in `(queued_at, id)` order and leaves 5 `queued`, and the no-sender tick runs `maintainOutbox` for each listed workspace and sends nothing (test: `apps/api/src/capabilities/decisions/delivery.test.ts`)

### Requirement: DEC-72 The send scope and recipients are checked again and fail closed
`deliverQueued` MUST re-check the sender's `gmail.send` scope before claiming a row. A false answer, or a row whose `from_user_id` is null, SHALL mark the row `failed` with `scope-missing` and send nothing; a thrown check MUST leave the row `queued` and send nothing. A guard answer `recipient_not_contact` SHALL mark the row `failed` with `recipient-unknown`; a guard answer `unavailable` or a thrown guard MUST leave the row `queued`; in both cases the sender MUST NOT be called.

#### Scenario: DEC-72 a lost scope or a stranger fails the row and a broken check holds it
- **GIVEN** queued rows whose scope check returns false, whose scope check throws, with a null `from_user_id`, whose recipient is not a contact, and whose contact lookup throws
- **WHEN** `deliverQueued` runs
- **THEN** the first and third are `failed` with `scope-missing` (the third without a scope check), the fourth is `failed` with `recipient-unknown`, the second and fifth are still `queued`, and the sender is never called (test: `apps/api/src/capabilities/decisions/delivery.test.ts`)

### Requirement: DEC-73 Delivery is at most once and failures carry a code
A sender failure SHALL mark the row `failed` with the sender's kebab-case code (`token-failed`, `send-rejected`, `send-unavailable`, `invalid-message`) and never be retried. A row left in `sending` MUST NOT be sent again, and two concurrent passes MUST send a row at most once.

#### Scenario: DEC-73 a failure is final and concurrent passes send once
- **GIVEN** one row whose sender answers `send-rejected`, one row left in `sending`, and one `queued` row claimed by two concurrent passes
- **WHEN** `deliverQueued` runs on all
- **THEN** the first is `failed` with `send-rejected` and not retried on a second pass, the `sending` row is untouched and never sent, and the third is sent once (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-74 Gmail messages are well formed
The Gmail `GmailSender` SHALL send plain-text UTF-8 mail with the subject RFC 2047 encoded when it is not printable ASCII, each encoded word at most 75 characters, and the message base64url encoded as `raw`. It MUST return `invalid-message` without a request when an address holds a CR or LF, and `token-failed`, `send-rejected` or `send-unavailable` for a token failure, a 4xx, or a 5xx or network error, never throwing.

#### Scenario: DEC-74 subject encoding and error mapping
- **GIVEN** a fake fetch and the subjects `Hello` and a non-ASCII subject longer than 75 encoded characters, and an address with a line break
- **WHEN** `GmailSender` sends, with the token step failing once and the Gmail step answering 400, then 503
- **THEN** the ASCII subject is unchanged, the other becomes `=?UTF-8?B?` words that decode to the original, the address case makes no request, and the failures map to `token-failed`, `send-rejected` and `send-unavailable` (test: `apps/api/src/capabilities/decisions/gmail-sender.test.ts`)

### Requirement: DEC-75 Rows that will never be sent are closed
`maintainOutbox` SHALL close an `awaiting` row whose proposal is `rejected` as `failed` with `not-approved`, and a `queued` or `sending` row 7 days after `queued_at` as `failed` with `abandoned`, setting `finished_at`; a closed row MUST NOT be sent.

#### Scenario: DEC-75 rejected and stale rows close
- **GIVEN** an `awaiting` row of a rejected proposal, a `queued` row queued 8 days ago, a `sending` row queued 8 days ago and a `queued` row queued 1 day ago
- **WHEN** `maintainOutbox` runs twice
- **THEN** the first three are `failed` with `not-approved`, `abandoned` and `abandoned`, the last stays `queued`, and the second run changes nothing (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-76 Undecided send proposals expire after 30 days
`maintainOutbox` SHALL reject every `pending` `send-mail` proposal older than 30 days with `reject_reason = 'expired'` and no `decided_by`, guarded by `status = 'pending'`; it MUST NOT touch younger send proposals or other action classes. The app role MUST NOT be able to decide a proposal without `decided_by` unless it is a `send-mail` proposal older than 30 days rejected with `expired` and `decided_at` set.

#### Scenario: DEC-76 old pending send proposals expire
- **GIVEN** pending send-mail proposals created 31 and 5 days ago, an old pending `stage_move` proposal and an approved old send proposal
- **WHEN** `maintainOutbox` runs twice, and the app role then rejects with no `decided_by`: an old pending send proposal with reason `no`, the 5-day send proposal with `expired`, and the old `stage_move` proposal with `expired`
- **THEN** only the 31-day send proposal is `rejected` with `expired`, the others are unchanged, the second run changes nothing, and all three direct updates are refused with 23514 (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-77 Decided send summaries are redacted after 30 days
`redact_decided_send_proposals(interval)` SHALL replace the `summary` of decided `send-mail` proposals decided longer ago than the interval with the fixed text `Send email (text removed after 30 days)`, only in the current workspace, and MUST leave other proposals alone. The app role MUST NOT be able to change a `summary` directly.

#### Scenario: DEC-77 only old decided send summaries are redacted
- **GIVEN** a send proposal decided 31 days ago, one decided 5 days ago, a pending one, an old non-send proposal, and an old send proposal in another workspace
- **WHEN** the function runs as the first workspace, and the app role then updates a summary directly
- **THEN** only the 31-day proposal has the fixed summary, the rest are unchanged, the function returns 1, and the direct update is rejected (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-78 Outbox text is cleared only after its summary is redacted, and the workspace stays listed
`maintainOutbox` SHALL set `subject` and `body` to null on `sent` or `failed` rows finished over 30 days ago only when their proposal's summary is already redacted. `list_outbound_mail_workspaces()` MUST include a workspace while any redaction, purge, expiry, close or delivery is pending.

#### Scenario: DEC-78 purge waits for redaction and listing follows the work
- **GIVEN** a `sent` row finished 31 days ago whose proposal was decided 20 days ago, then the same row after its proposal is 31 days past decision, and a second workspace with nothing pending
- **WHEN** the purge statement runs on its own, then `maintainOutbox` runs, reading the listing function at each stage
- **THEN** the lone purge clears nothing and the workspace is listed, `maintainOutbox` redacts the summary before clearing subject and body, and afterwards the workspace is no longer listed while the idle workspace never was (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)

### Requirement: DEC-79 Every send is audited and tenant-isolated
Every status change of an `outbound_mail` row made by delivery SHALL be audited (ADR-0010) with the system actor and without subject or body values. The redaction function MUST act only on the current workspace and the listing function MUST return workspace ids only; with no workspace set `maintainOutbox` and `deliverQueued` see no rows. Both definer functions MUST raise 42501 when their owner cannot bypass RLS, never returning an empty result.

#### Scenario: DEC-79 audit and isolation
- **GIVEN** queued rows in workspaces A and B
- **WHEN** `deliverQueued` runs as A, then with no workspace set, then both definer functions are called after their owner is switched to a role without bypassrls (in a rolled-back transaction)
- **THEN** A's row is `sent` with audit rows for the claim and the mark naming the system actor and no mail text, B's row is untouched, the run with no workspace changes nothing, and both function calls raise 42501 (test: `apps/api/src/capabilities/decisions/delivery.db.test.ts`)
