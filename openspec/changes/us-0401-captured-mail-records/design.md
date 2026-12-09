# Design: released mail becomes records with evidence

## Decisions a builder could get wrong

- **One transaction for records and evidence.** `resolveReleasedItem` reads the item in its own short workspace read, then calls `resolveParticipant` with an `onWritten` hook. The resolver calls the hook exactly once, after its last record and identity write and before commit, with the final `written` list (never per step, so nothing is stored for a value a later step skips). If anything in the hook throws, the whole resolve rolls back: no contact, company, identity or evidence row, and the error propagates (fail closed, ADR-0004). Records never exist without evidence.
- **One AI write path (#118).** #118 says AI values reach record columns only through `applyAiValue`. This change uses its transaction-client form (the pool form is a wrapper that opens a transaction and calls it; #118 must export it, see Contracts):
  - `kind: 'fill'` (a null column on a reused contact or company: contact `title` and company link, company `domain`): with a hook, the resolver does not write the column; the hook calls `applyAiValue` on the resolver's client. That call locks the row (`select ... for update`), appends the evidence value, and writes the column only if no person edit wins, so a member's PATCH and this write cannot interleave. A field a person cleared stays null; its AI value is still appended to the ledger, as #118 specifies (history stays complete), but never wins.
  - `kind: 'created'` (values on a contact or company this resolve inserted): `applyAiValue` covers existing rows only, and a row created inside this transaction has no person edit, so the resolver inserts these values with the row and the hook appends their evidence with #118's transaction-client evidence insert.
  - A column that is not null is never listed: the resolver never overwrites a value and never re-attributes a member's value (ADR-0004 rule 3). A winner or lock read that fails rejects and rolls back; it never falls back to writing the AI value.
  - Without a hook (#73's existing callers) the resolver behaves as #73 specifies.
- **Field names.** `field` in `written` and in every evidence entry is the view property name from #118's field allow-list (`email`, `title`, the contact's company link, `name`, `domain`), so the evidence insert accepts it.
- **Idempotent.** A second run of the same item reuses the records, whose columns are now set, so `written` is empty and nothing is appended.
- **Only `released` items.** `captureReader(client)` returns the row; a missing or other-workspace id (RLS) throws a not-found error, a `held` item a not-released error; both before any write. A held item never reaches records (rule 7).
- **Quote is verbatim data.** The sender string or the signature line, at most 200 characters (the resolver already ignores longer lines); stored as text and never interpreted (rule 6). `value` is the stored column value (`email` the normalised address, `title`, company `name`, company `domain`).
- **Deterministic source.** No model call: `model` is `rules`, `task` is `resolve-participant`. Sender-derived values (`email`, `domain`, a company name taken from the domain) have confidence 1; signature-derived (`title`, company name from a signature) 0.8.
- **Empty inputs.** A null or empty snippet means no signature: contact and company come from the address alone. A free-mail sender yields a contact with only `email` evidence. A malformed sender throws `InvalidAddressError`; nothing is written and the item stays released.
- **No backfill.** Records created by the resolver before this change get no evidence rows; only values written from now on have evidence.
- **Ordering across changes.** #69 (capture items) is merged. Built after #73 (resolver), #64 (ledger), #65 (person edits, winner), #118 (`applyAiValue`, the transaction-client evidence forms and the field allow-list) and #96 (deleting a contact or company deletes its evidence, so quotes never outlive a record; a later resolve of the same sender recreates the record with fresh evidence).
- Cross-capability access only through `index.ts` exports (rule 9).

## Wiring

Forms: None.
Navigation: None.

## Access

- Read: `mycrm_app` in the item's workspace reads `capture_items` under existing RLS.
- Write: only this function, as actor `system`, writes `contacts`, `companies`, `entity_identities` and `field_values`, through their owners' exports (records' `applyAiValue` for fills, evidence's transaction-client insert).
- Filter: every query runs in the workspace scope, so RLS limits it to `app.workspace_id`.
- Volume: one item per call, a handful of rows.
- Access columns: `workspace_id` comes from the context, never from the item or caller input.

## Data model

None. No new table or column.

## Contracts

- `resolveParticipant` result gains `written` and its input gains optional `onWritten`; both additive, so existing callers (#73's tests, #74) are unaffected.
- New exports: `resolveReleasedItem`, `captureReader` and two error classes (not found, not released). No shared types, no HTTP route.
- Needed from #118: the transaction-client form of `applyAiValue` (same checks and result `{ applied, reason }`, run on a caller's client; the pool form wraps it) alongside the transaction-client evidence insert it already exports. #118 must export it before this change is built; this change does not edit records or evidence.

## Failure modes

- Item read fails (database): rejects, nothing written.
- Row lock, winner read, evidence insert or column write fails (inside `applyAiValue` or the evidence insert): the single transaction rolls back, the error propagates, never a fallback to writing the AI value.
- Concurrent runs of one item: the resolver's locks and unique keys give one contact; the second run's `written` is empty, so evidence is written once.
- Errors for the future caller (the follow-up issue that calls this on release): `InvalidAddressError`, `ItemNotReleasedError` and `ItemNotFoundError` are permanent; the caller must not retry them, and the item stays `released` with no records. Any other error (database, lock) is transient: nothing was written and the same call may be retried, because a repeat writes each value and its evidence once (ENT-44).

## Alternatives

- Write evidence in a second transaction through the store: simpler, but a failure between the two leaves values with no evidence; rejected.
- Have the resolver read the winning value itself and fill columns through records: a member's edit could commit between the read and the write, and it would be a second lock rule next to #118's; rejected.
- Have capture call the resolver: capture would import entity-resolution and evidence; the reverse keeps capture a plain queue.

## ADR impact

Follows ADR-0004 (evidence, a person's edit wins), ADR-0005 (system actor, no send, AI writes through one path), ADR-0007 (no model), ADR-0010 (audited writes). No new ADR.
