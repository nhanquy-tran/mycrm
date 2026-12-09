## ADDED Requirements

### Requirement: CAP-80 Removing a mail's source text scrubs proposal payloads
`removeProposalPayloads` SHALL, for current-workspace `message` proposals whose `source_id` or `payload.items[*].sourceId` is a given key (item uuid or `account:messageid`), replace `payload` with `{"kind": <kind>, "sourceRemoved": true}` in every status and reject those still `pending` with reason `source-removed`. Other statuses MUST keep their decision. A second run, no workspace or an empty list MUST change 0 rows.

#### Scenario: CAP-80 payloads are scrubbed in every status and only pending rows are rejected
- **GIVEN** in workspace A mail `m1` with source id `a@x.test:msg1`, a pending `memory.facts` proposal stored under that source id with fact quotes, a `done` one under `m1`'s uuid, an `approved` `custom_field_backfill` proposal whose first item is from `m2` and whose second item has `sourceId` `a@x.test:msg1`, a pending proposal from `m2`, and a pending one from `m1` in workspace B
- **WHEN** `removeProposalPayloads` runs as A with both keys of `m1` twice, then with no workspace set and with an empty list
- **THEN** the three matching A payloads read back as the tombstone with no quote or fact text anywhere in the row's payload, the pending one is `rejected` with `reject_reason` `source-removed`, the `done` and `approved` ones keep their status and decision, the `m2` and B proposals are untouched, and the second, unset and empty runs change 0 rows (test: `apps/api/src/capabilities/decisions/remove-payloads.db.test.ts`)

### Requirement: CAP-81 Only the removal may change a proposal payload
`mycrm_app` MUST NOT change `proposals.payload`, and the transition guard SHALL refuse any payload change other than the tombstone written by the removal function.

#### Scenario: CAP-81 direct payload edits and a wrong tombstone are refused
- **GIVEN** a pending proposal with a `memory.facts` payload in workspace A
- **WHEN** `mycrm_app` updates `payload` to new text and to the tombstone, and the table owner updates `payload` to other text and to a tombstone with a different `kind`
- **THEN** the two `mycrm_app` updates fail with SQLSTATE `42501`, the two owner updates fail with SQLSTATE `23514`, and the payload is unchanged (test: `apps/api/src/capabilities/decisions/remove-payloads.db.test.ts`)

### Requirement: CAP-82 A mailbox purge and a sender exclusion scrub payloads
Purging a mailbox and adding an `address` or `domain` exclusion SHALL also scrub the payloads of proposals from the matched mail, in the same transaction, using the same matching and keys as the quote removal (CAP-73, CAP-74); other mail's payloads MUST stay.

#### Scenario: CAP-82 purge and exclusion scrub the matching payloads
- **GIVEN** pending `memory.facts` proposals with fact quotes from mail of `a@x.test` (stored under its `account:messageid` source id), of `ann@big.test` (stored under its uuid) and of `b@x.test`
- **WHEN** `purgeMailboxData` runs for `a@x.test` and an `address` rule for `Ann@Big.test` is added, both with the real removers
- **THEN** the first two proposals have the tombstone payload and are `rejected` with `source-removed`, and the `b@x.test` proposal keeps its payload and stays pending (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`)

### Requirement: CAP-83 A failed payload scrub rolls back and leaks nothing
`removeProposalPayloads` MUST raise SQLSTATE 42501 when its function owner is neither superuser nor `bypassrls`, a failure MUST roll back the purge or exclusion so payloads, held mail and the rule are unchanged, and no mail text MAY be logged.

#### Scenario: CAP-83 a function owner without bypassrls fails the purge and the exclusion
- **GIVEN** a held mail item of `a@x.test` and a pending proposal whose payload quotes it, with `decisions_remove_proposal_payloads` owned by a role with neither superuser nor `bypassrls`, and a console spy
- **WHEN** `purgeMailboxData` with the real removers runs in a transaction, and an `address` rule for the sender is added
- **THEN** each fails with SQLSTATE `42501`, after rollback the payload text, the pending status, the held item and its cursor exist and no rule is stored, and nothing written to the console contains the quote text (tests: `apps/api/src/capabilities/capture/purge.db.test.ts`, `apps/api/src/capabilities/capture/exclusions.db.test.ts`)

### Requirement: CAP-84 A removal racing an approval never leaves mail text
The removal MUST wait for the proposal row lock, so a removal that overlaps an approval scrubs the finished row; a proposal is never left pending with its text.

#### Scenario: CAP-84 a removal during an approval scrubs the result
- **GIVEN** a pending `memory.facts` proposal from mail `m1`, and a transaction that has locked it with `select ... for update` to approve it
- **WHEN** `removeProposalPayloads` starts on another connection for `m1`'s keys, and the approving transaction then sets the proposal `done` and commits
- **THEN** the removal completes after the commit, the proposal is `done` (not rejected) with the tombstone payload, and no column of the proposal holds the fact quotes (test: `apps/api/src/capabilities/decisions/remove-payloads.db.test.ts`)
