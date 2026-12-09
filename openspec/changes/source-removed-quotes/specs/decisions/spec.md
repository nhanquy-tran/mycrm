## MODIFIED Requirements

### Requirement: DEC-30 Proposals are stored per workspace with evidence, and creation is idempotent
`proposals` SHALL have forced RLS, `workspace_id`, the audit trigger, and NOT NULL non-blank `source_type`, `source_id`, `summary`; `evidence_quote` MUST be non-blank unless null with `quote_removed_at` set (source mail removed). An `instruction` source MUST have a uuid `source_id` and a quote of at most 500 characters. `createProposal` MUST store the trimmed quote with a `pending` row, refuse a blank or over-long quote, and return the existing row for a repeated `dedupe_key`.

#### Scenario: DEC-30 a proposal needs evidence and a retried create makes one row
- **GIVEN** a workspace A and an input with a `dedupe_key` and the quote `  Please move Acme to won  `
- **WHEN** `createProposal` runs twice with it, then once each with a blank `source_id`, a blank quote, an `instruction` source with a generated uuid and a 500-character sentence, and an `instruction` sentence of 501 characters, and a direct insert adds an `instruction` row whose `source_id` is `abc`
- **THEN** one row for the `dedupe_key` exists, `pending`, with the quote `Please move Acme to won`; the 500-character instruction is stored; the blank inputs and the 501-character sentence are refused and store nothing; the `abc` row fails with a check violation; and each insert is audited (test: `apps/api/src/capabilities/decisions/proposals.db.test.ts`)

## ADDED Requirements

### Requirement: CAP-72 A proposal whose source mail is removed loses its quote and, if pending, is rejected
`removeProposalQuotes` SHALL, for current-workspace proposals with `source_type` `message` whose `source_id` is a given key (item uuid or `account:messageid`), set `evidence_quote` null and `quote_removed_at`, and reject those still `pending` with reason `source-removed` (only where `status` is `pending`). Decided proposals MUST keep status and decision; a second run MUST change 0 rows; the app role MUST NOT change `evidence_quote` directly, set it null, or set `reject_reason` `source-removed`.

#### Scenario: CAP-72 a pending proposal is rejected, a decided one only loses its quote
- **GIVEN** in workspace A a pending proposal stored under mail `m1`'s source id `a@x.test:msg1` and an `approved` one stored under `m1`'s uuid, a pending one from mail `m2`, and a pending one from `m1` in workspace B
- **WHEN** `removeProposalQuotes` runs as A with both keys of `m1` twice, and as `mycrm_app` three direct updates on A's `m2` proposal set `evidence_quote` to other text, set it null with `quote_removed_at`, and reject it with `reject_reason` `source-removed`
- **THEN** A's pending `m1` proposal is `rejected` with `reject_reason` stored as `source-removed` (read back from the row) and quote null, the approved one keeps its status and decision with quote null, the `m2` proposal and B's are untouched, the second run changes 0 rows, and each of the three direct updates fails and leaves the `m2` proposal pending with its quote (test: `apps/api/src/capabilities/decisions/remove-quotes.db.test.ts`)
