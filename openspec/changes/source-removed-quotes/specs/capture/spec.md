## ADDED Requirements

### Requirement: CAP-73 A mailbox purge deletes the quotes taken from that mailbox's mail
`purgeMailboxData` SHALL, given `QuoteRemovers`, remove the quotes of every evidence row and proposal whose source is a mail item of the account (any status) on the caller's client before it deletes the held mail, and MUST leave values and other accounts' quotes unchanged. The removal SHALL run on the connection store's client and transaction both on disconnect and on reconnect with a different account (the old account is purged).

#### Scenario: CAP-73 a purge deletes the account's quotes and keeps the values
- **GIVEN** workspace A with released mail items of `a@x.test` and `b@x.test`, one field value with a quote from each stored under the item's `account:messageid` source id, and a pending proposal stored under the `a@x.test` item's uuid
- **WHEN** `purgeMailboxData` runs for `a@x.test` with the real removers
- **THEN** the `a@x.test` field value has quote null, `quote_removed_at` set and its value unchanged, the proposal is `rejected` with reason `source-removed`, and the `b@x.test` field value still has its quote (test: `apps/api/src/capabilities/capture/purge.db.test.ts`)

#### Scenario: CAP-73 reconnecting with another account deletes the old account's quotes
- **GIVEN** a Google connection for `a@x.test` with a field value quoting `a@x.test`'s mail, and the connection store wired with the real purge and removers
- **WHEN** the store upserts the same user's connection with account `c@x.test`, then again with `c@x.test`
- **THEN** after the first upsert the connection row holds `c@x.test` and the `a@x.test` field value has quote null, `quote_removed_at` set and its value unchanged, and the second upsert removes nothing more (test: `apps/api/src/capabilities/connections/connections.db.test.ts`)

### Requirement: CAP-74 A sender or domain exclusion deletes the quotes of the matching mail
`addExclusion` SHALL, for an `address` rule, remove the quotes of mail from that sender (case-insensitive, the address taken from a `Name <addr>` sender as in mail search) and, for a `domain` rule, from that domain and its subdomains, in the same transaction as the rule insert. A `label` rule MUST remove nothing, and a sender with no evidence MUST add the rule without error. The `POST /capture/exclusions` route built by the app SHALL use a store with the removers.

#### Scenario: CAP-74 address and domain rules remove only the matching quotes
- **GIVEN** quotes from mail by `Ann <ann@big.test>` (stored under the item's uuid), `bob@sub.big.test` (stored under its `account:messageid` source id) and `cy@other.test`, and a sender `dee@big.test` with no evidence
- **WHEN** an `address` rule for `Ann@Big.test` is added, then a `domain` rule for `big.test`, then a `label` rule for `news`, then an `address` rule for `dee@big.test`, and finally `POST /capture/exclusions` through `createApp` (default store, no override) adds an `address` rule for `cy@other.test`
- **THEN** after the first only Ann's quote is null, after the second Bob's is null too, Cy's quote and every value remain until the route call, the label rule changes no quote, the rule for Dee is stored without error, and the route answers 201 and Cy's quote is then null (test: `apps/api/src/capabilities/capture/exclusions.db.test.ts`)

### Requirement: CAP-75 A failed quote removal rolls back the purge or exclusion
If a remover fails, `purgeMailboxData` and `addExclusion` SHALL fail, the surrounding transaction MUST roll back so the quotes, held mail, cursors and exclusion rule are unchanged, `POST /capture/exclusions` MUST answer 503, and no mail text MAY be logged. Each removal function MUST raise SQLSTATE 42501 when its owner is neither superuser nor `bypassrls`, so the purge or exclusion fails instead of committing with the quotes left.

#### Scenario: CAP-75 a failing remover leaves everything in place and logs no mail text
- **GIVEN** a held mail item with its cursor, a field value with a quote, and a remover that throws an error containing the quote text
- **WHEN** `purgeMailboxData` runs in a transaction and `POST /capture/exclusions` adds a rule for the sender
- **THEN** the purge rejects and after rollback the quote, the held item and the cursor still exist, the route answers 503 and no rule is stored, and nothing written to the console contains the quote text (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.test.ts`)

#### Scenario: CAP-75 a function owner without bypassrls makes the purge and the exclusion fail
- **GIVEN** a held mail item of `a@x.test` with a field value and a pending proposal quoting it, and `evidence_remove_quotes`, then `decisions_remove_proposal_quotes`, owned by a role with neither superuser nor `bypassrls`
- **WHEN** `purgeMailboxData` with the real removers runs in a transaction, and an `address` rule for the sender is added
- **THEN** each fails with SQLSTATE `42501`, and after rollback the quotes, the pending proposal, the held item and its cursor still exist and no rule is stored (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`)
