# Design: released mail becomes records with evidence

## Decisions a builder could get wrong

- **One transaction for records and evidence.** `resolveReleasedItem` reads the item in its own short workspace read, then calls `resolveParticipant` with an `onWritten` hook; the hook runs on the resolver's client before commit and calls `evidenceWriter(client)` once per `written` entry. If any evidence insert throws, the whole resolve rolls back: no contact, company, identity or evidence row, and the error propagates (fail closed, ADR-0004). Records never exist without evidence.
- **Only values the resolver wrote get evidence.** A reused identity or hand-made record yields an empty `written`, so no evidence is added and a person's value is never overwritten or re-attributed (ADR-0004 rule 3). A second run of the same item writes nothing; evidence rows are not duplicated.
- **Only `released` items.** `captureReader(client)` returns the row; a missing or other-workspace id (RLS) throws a not-found error, a `held` item a not-released error; both before any write. A held item never reaches records (rule 7).
- **Quote is verbatim data.** The sender string or the signature line, at most 200 characters (the resolver already ignores longer lines); stored as text and never interpreted (rule 6). `value` is the stored column value (`email` the normalised address, `title`, company `name`, company `domain`).
- **Deterministic source.** No model call: `model` is `rules`, `task` is `resolve-participant`. Sender-derived values (`email`, `domain`, a company name taken from the domain) have confidence 1; signature-derived (`title`, company name from a signature) 0.8.
- **Empty inputs.** A null or empty snippet means no signature: contact and company come from the address alone. A free-mail sender yields a contact with only `email` evidence. A malformed sender throws the resolver's invalid-address error; nothing is written and the item stays released (the caller decides).
- **Ordering across changes.** Built after #73 (resolver), #69 (capture items), #64 (ledger) and #96 (deleting a contact or company deletes its evidence, so quotes never outlive a record; a later resolve of the same sender recreates the record with fresh evidence).
- Cross-capability access only through `index.ts` exports (rule 9).

## Wiring

Forms: None.
Navigation: None.

## Access

- Read: `mycrm_app` in the item's workspace reads `capture_items` under existing RLS.
- Write: only this function, as actor `system`, writes `contacts`, `companies`, `entity_identities` (through their owners' exports) and `field_values`.
- Filter: every query runs in `withWorkspace`, so RLS limits it to `app.workspace_id`.
- Volume: one item per call, a handful of rows.
- Access columns: `workspace_id` comes from the context, never from the item or caller input.

## Data model

None. No new table or column.

## Contracts

`resolveParticipant` result gains `written` and its input gains optional `onWritten`; both additive, so existing callers are unaffected. New exports: the three functions above and two error classes (not found, not released). No shared types, no HTTP route (so no status codes to map).

## Failure modes

- Item read fails (database): rejects, nothing written.
- Resolver or evidence insert fails: the single transaction rolls back, the error propagates, the item remains released and can be retried.
- Concurrent runs of one item: the resolver's locks and unique keys give one contact; the second run's `written` is empty, so evidence is written once.

## Alternatives

- Write evidence in a second transaction through the store: simpler, but a failure between the two leaves values with no evidence; rejected.
- Have capture call the resolver: capture would import entity-resolution and evidence; the reverse keeps capture a plain queue.

## ADR impact

Follows ADR-0004 (evidence, a person's edit wins), ADR-0005 (system actor, no send), ADR-0007 (no model), ADR-0010 (audited writes). No new ADR.
