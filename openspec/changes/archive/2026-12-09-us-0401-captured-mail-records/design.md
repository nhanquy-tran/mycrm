# Design: released mail becomes records with evidence

## Decisions a builder could get wrong

- **One transaction for records and evidence.** `resolveReleasedItem` reads the item in its own short workspace read, then calls `resolveParticipant` with an `onWritten` hook. The resolver calls the hook exactly once, after its last record and identity write and before commit, with the final `written` list (never per step, so nothing is stored for a value a later step skips). If anything in the hook throws, the whole resolve rolls back: no contact, company, identity or evidence row, and the error propagates (fail closed, ADR-0004). Records never exist without evidence.
- **One AI write path (#118).** Every value and its evidence go through `applyAiValue(pool, workspaceId, input, { client })` on the resolver's client; this change never writes `field_values` or a record column itself and exports no evidence writer.
  - `kind: 'fill'` (a null column on a reused contact or company: contact `title` and company link, company `domain`): with a hook, the resolver does not write the column; it lists the entry. `applyAiValue` locks the row, appends the evidence and writes the column only if no person edit wins, so a member's PATCH and this write cannot interleave.
  - `kind: 'created'` (values on a contact or company this resolve inserted): the resolver inserts the row with these values (it needs `email` and the name to create it); `applyAiValue` then records the evidence and writes the same value again, as #118 specifies for rows inserted earlier in the same transaction.
  - **Person edits are skipped, not re-appended.** Before each `applyAiValue` call the hook reads the field with `evidenceTx(client).getWinningValue`. If the winner is a person edit (including a cleared field, value null), the entry is skipped: no ledger row, no column write. This read only skips; it never decides a write, which stays with `applyAiValue` under its row lock (a person edit that commits after the read still wins there). Without the skip, a cleared field would stay null and gain a new ledger row on every run or retry.
  - A column that is not null is never listed: the resolver never overwrites a value and never re-attributes a member's value (ADR-0004 rule 3). A winner read, row lock, evidence insert or column write that fails throws, and the whole resolve rolls back; never a fallback to writing the AI value.
  - Without a hook (#73's existing callers) the resolver behaves as #73 specifies.
- **Field names.** `field` in `written` and in every evidence entry is the view property name from #118's field allow-list (`email`, `title`, the contact's company link, `name`, `domain`), so `applyAiValue` accepts it.
- **Idempotent.** A second run of the same item reuses the records: filled columns are now set, so they are not listed, and a field a person cleared is skipped as above. Nothing is appended, so a retry is safe.
- **Admission (ADR-0005).** #118's `applyAiValue` rejects any call without `admitted: true` and writes nothing. The admission function arrives with US-0701; until then the resolve run passes `admitted: true` as the ADR-0005 marker, since it is a system job with no autonomy setting to check. US-0701 replaces the marker with the admission call, before the hook's first `applyAiValue`.
- **Mailbox disconnect.** Quotes from mail stay in `field_values` after US-0304's disconnect purge, like the records they support; they go only when the record is deleted (#96).
- **Only `released` items.** `captureReader(client)` returns the row; a missing or other-workspace id (RLS) throws a not-found error, a `held` item a not-released error; both before any write. A held item never reaches records (rule 7).
- **Quote is verbatim data.** The sender string or the signature line, at most 200 characters (the resolver already ignores longer lines); stored as text and never interpreted (rule 6). `value` is the stored column value (`email` the normalised address, `title`, company `name`, company `domain`).
- **Deterministic source.** No model call: `model` is `rules`, `task` is `resolve-participant`. Sender-derived values (`email`, `domain`, a company name taken from the domain) have confidence 1; signature-derived (`title`, company name from a signature) 0.8.
- **Empty inputs.** A null or empty snippet means no signature: contact and company come from the address alone. A free-mail sender yields a contact with only `email` evidence. A malformed sender throws `InvalidAddressError`; nothing is written and the item stays released.
- **No backfill.** Records created by the resolver before this change get no evidence rows; only values written from now on have evidence.
- **Ordering across changes.** #69 (capture items) is merged. Built after #73 (resolver), #64 (ledger), #65 (person edits, winner), #118 (`applyAiValue` with `options.client`, `evidenceTx` and the field allow-list) and #96 (deleting a contact or company deletes its evidence, so quotes never outlive a record; a later resolve of the same sender recreates the record with fresh evidence).
- Cross-capability access only through `index.ts` exports (rule 9).

## Wiring

Forms: None.
Navigation: None.

## Access

- Read: `mycrm_app` in the item's workspace reads `capture_items` under existing RLS.
- Write: only this function, as actor `system`, writes `contacts`, `companies`, `entity_identities` and `field_values`, through their owners' exports (records' `applyAiValue` for every value and its evidence).
- Filter: every query runs in the workspace scope, so RLS limits it to `app.workspace_id`.
- Volume: one item per call, a handful of rows.
- Access columns: `workspace_id` comes from the context, never from the item or caller input.

## Data model

None. No new table or column.

## Contracts

- `resolveParticipant` result gains `written` and its input gains optional `onWritten`; both additive, so existing callers (#73's tests, #74) are unaffected.
- New exports: `resolveReleasedItem`, `captureReader` and two error classes (not found, not released). No shared types, no HTTP route.
- Uses #118's `applyAiValue` with `options.client` and `evidenceTx(client)`; this change does not edit records or evidence.

## Failure modes

- Item read fails (database): rejects, nothing written.
- Winner read, row lock, evidence insert or column write fails (the hook's skip read or inside `applyAiValue`): the single transaction rolls back, the error propagates, never a fallback to writing the AI value.
- Concurrent runs of one item: the resolver's locks and unique keys give one contact; the second run's `written` is empty, so evidence is written once.
- Errors for the future caller (the follow-up issue that calls this on release): `InvalidAddressError`, `ItemNotReleasedError` and `ItemNotFoundError` are permanent; the caller must not retry them, and the item stays `released` with no records. Any other error (database, lock) is transient: nothing was written and the same call may be retried, because a repeat writes each value and its evidence once (ENT-44).

## Alternatives

- Write evidence in a second transaction through the store: simpler, but a failure between the two leaves values with no evidence; rejected.
- Have the resolver read the winning value itself and fill columns through records: a member's edit could commit between the read and the write, and it would be a second lock rule next to #118's; rejected.
- Have capture call the resolver: capture would import entity-resolution and evidence; the reverse keeps capture a plain queue.

## ADR impact

Follows ADR-0004 (evidence, a person's edit wins), ADR-0005 (system actor, no send, AI writes through one path), ADR-0007 (no model), ADR-0010 (audited writes). No new ADR.
