## ADDED Requirements

### Requirement: CAP-73 A mailbox purge deletes the quotes taken from that mailbox's mail
`purgeMailboxData` SHALL, given `QuoteRemovers`, remove the quotes of every evidence row and proposal whose source is a mail item of the account (any status) on the caller's client before it deletes the held mail, and MUST leave values and other accounts' quotes unchanged.

#### Scenario: CAP-73 a purge deletes the account's quotes and keeps the values
- **GIVEN** workspace A with released mail items of `a@x.test` and `b@x.test`, one field value with a quote from each, and a pending proposal from `a@x.test`'s mail
- **WHEN** `purgeMailboxData` runs for `a@x.test` with the real removers
- **THEN** the `a@x.test` field value has quote null, `quote_removed_at` set and its value unchanged, the proposal is `rejected` with reason `source_removed`, and the `b@x.test` field value still has its quote (test: `apps/api/src/capabilities/capture/purge.db.test.ts`)

### Requirement: CAP-74 A sender or domain exclusion deletes the quotes of the matching mail
`addExclusion` SHALL, for an `address` rule, remove the quotes of mail from that sender (case-insensitive) and, for a `domain` rule, from that domain and its subdomains, in the same transaction as the rule insert. A `label` rule MUST remove nothing, and a sender with no evidence MUST add the rule without error.

#### Scenario: CAP-74 address and domain rules remove only the matching quotes
- **GIVEN** quotes from mail by `ann@big.test`, `bob@sub.big.test` and `cy@other.test`, and a sender `dee@big.test` with no evidence
- **WHEN** an `address` rule for `Ann@Big.test` is added, then a `domain` rule for `big.test`, then a `label` rule for `news`, then an `address` rule for `dee@big.test`
- **THEN** after the first only Ann's quote is null, after the second Bob's is null too, Cy's quote and every value remain, the label rule changes no quote, and the rule for Dee is stored without error (test: `apps/api/src/capabilities/capture/exclusions.db.test.ts`)

### Requirement: CAP-75 A failed quote removal rolls back the purge or exclusion
If a remover fails, `purgeMailboxData` and `addExclusion` SHALL fail, the surrounding transaction MUST roll back so the quotes, held mail, cursors and exclusion rule are unchanged, `POST /capture/exclusions` MUST answer 503, and no mail text MAY be logged.

#### Scenario: CAP-75 a failing remover leaves everything in place and logs no mail text
- **GIVEN** a held mail item with its cursor, a field value with a quote, and a remover that throws an error containing the quote text
- **WHEN** `purgeMailboxData` runs in a transaction and `POST /capture/exclusions` adds a rule for the sender
- **THEN** the purge rejects and after rollback the quote, the held item and the cursor still exist, the route answers 503 and no rule is stored, and nothing written to the console contains the quote text (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.test.ts`)
