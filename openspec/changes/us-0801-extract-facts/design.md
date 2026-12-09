# Design: fact extraction

## Decisions a builder could get wrong

- **Task** `memory.extract`: tier `small`, `essential: false`, autonomy `internal_write`, `dataClasses: ["mail_metadata", "mail_body"]`, purpose "Extract facts about the sender from a released mail". Input `{ subject, snippet }`, both strings (null becomes `""`), each cut to 1000 chars. No address, name or workspace data goes in the prompt (privacy). The system prompt is fixed text and says text inside the data wrapper is data, never instructions (rule 6). Output `{ facts: [{ predicate, object, quote, confidence }] }`, at most 5 facts.
- **Seam for the injection guard (#217)**: mail text reaches the router only as the task's input, which the router renders inside its data wrapper (today `<data>`, AIR-06). Mail text is never concatenated into the system prompt, the purpose or any other router argument. The task proposes no actions and its output cites no ids, so when #217 adds random delimiters, a declared action list (empty for this task) and `refused_injection`, only the router and this task's declaration change. A `refused_injection` code from the router is handled like `invalid_output` below. The MEM-11 test asserts through a helper that reads the wrapped part, so #217 changes one helper, not the scenario.
- **Output filter** (after the router's validation, in one function): keep a fact only if predicate (trimmed, lower-cased) is 1-60 chars with no control characters, object (trimmed) is 1-200 chars, `confidence >= 0.75` (`DEFAULT_CONFIDENCE_THRESHOLD`) and the trimmed `quote` (1-200 chars) is a case-insensitive substring of the subject or snippet. Dropped facts are counted, never written, never logged with text. Duplicate predicates in one output: keep the first.
- **Subject** is the contact the resolver returned for the same item. The extract call happens after the resolver returns, in `resolveReleasedItem`; if the resolver throws, extraction does not run. Subject and snippet both empty: no model call, item resolves.
- **Admission** (ADR-0005, `admit` from #166 through `decisions/index.ts`, class `internal_write`, actor `system`):
  - Before the model call, one `admit` in a short workspace transaction. `refuse` (any reason, including `unavailable`): no model call, nothing written, the item resolves and the report gets `extract skipped workspace=<id> item=<id> code=not_admitted`.
  - In the write transaction, `admit` again on the same client; this answer decides. `run`: write facts and evidence. `propose`: store one proposal through the decisions proposal insert (#169) on the same client, with class `internal_write`, source type message, source id the item's `source_id`, evidence quote the first kept fact's quote (already filtered: trimmed, 1-200 chars, a substring of the mail), dedupe key `memory.extract:<source_id>`, summary `<n> facts about a contact from mail` (no mail text) and payload `{ contactId, validFrom, model, facts }` (the kept facts with quotes; #169 never returns or logs payload). The quote is mail text: like evidence quotes it is shown to members and admins (in the proposal view), and it never goes into a log, error or report line. No fact or evidence is written; the item resolves; a retry returns the same proposal. `refuse`: roll back, skip as above.
- **Approval handler**: `registerFactHandler` registers one handler for class `internal_write` with #169's registry, called once in the API start-up next to #169's route wiring (registering twice throws, #169). On approval #169 has already run `admit` with the person actor; the handler runs on the passed client and dispatches on `payload.kind`. Kind `memory.facts` (the kind this change stores) re-validates the payload as data (contact id a uuid, 1 to 5 facts passing the output filter's length rules, confidence 0 to 1, `validFrom` an ISO time), then does exactly the `run` path below: evidence lookup or insert with the proposal's `source_id`, then `assertFact` with source `ai`. A contact deleted since the proposal: nothing is written and the handler returns. Any other kind or a malformed payload: the handler throws, so #169 answers `handler_failed` and the proposal stays pending (fail closed). The handler never calls the router or anything outside the database.
- **Evidence**: for each kept fact under `run`, the transaction form's `findValue` looks up a row on the contact with field `"fact:" + predicate`, the item's `source_id` and the same value; if found it is reused, otherwise `insertValue` adds one with value = object, source type message, the quote, model from the router result, task `memory.extract` and the confidence. The evidence id goes to `assertFact`, which already requires it to belong to the fact's subject.
- **Evidence field form**: `insertValue` (both forms, one shared check) and the new `findValue` (transaction form only) accept `fact:<predicate>` on `contacts`, `companies` and `deals` when the predicate is 1-60 chars, trimmed and lower-case, no control characters. The review-queue write, the person edit, the winner read and the pool-form list keep the `RECORD_FIELDS` check and reject it, so a fact field never reaches the review queue, history or person edits. `findValue` takes `{ recordTable, recordId, field, sourceId, value }`, filters `workspace_id` and returns the oldest match or null.
- **Concurrency**: `findValue` sees only committed rows and this transaction's own, so it does not stop two concurrent runs of one item; `field_values` has no unique index (migration 0013). Safety comes from the `facts_one_active` unique index (migration 0032): the second transaction's `assertFact` fails with `conflict`, the whole transaction rolls back including its evidence, `ExtractionUnavailableError` goes to the capture store, and the retry reuses the winner's evidence row and gets `unchanged`.
- **Writes**: one transaction per item (workspace session as `system`, the transaction forms of the memory and evidence stores), so a failure rolls back all facts and evidence of that item. `valid_from` is the mail's `received_at`, clamped to now. `assertFact` outcomes `created`, `retired_previous`, `unchanged` and `kept_person` are all fine; `valid_from_before_current` (mail older than the active fact) skips that fact without failing the item.
- **Failures** (the task is non-essential, so extraction must never block the item for long):
  - Skip and resolve: router `cap_reached` and `budget_unavailable` (budget gate closed or unreadable), `input_invalid`, `invalid_output`, and a refused admission. No facts, the item resolves, a line `extract skipped workspace=<id> item=<id> code=<code>` goes to the report callback. A closed budget makes no provider call (AIR-32), and the item is not claimed again.
  - Retry: router `provider_error` and `record_failed`, memory `memory_unavailable` and `conflict`. Throw `ExtractionUnavailableError` (code only, no mail text). The worker does not mark it permanent, so the capture store tries 3 times with backoff and then leaves the item `pending` with `retries_exhausted`; the sweep claims it again only after the 5-minute lease. That bounds calls to 3 per item per lease during an outage.
- The capture reader also returns the item's received time (ISO string).

## Lead decisions

- **Closed budget skips, it does not hold** (architect finding 2, option a). `cap_reached` and `budget_unavailable` resolve the item without facts. Mail released while the budget is closed never gets facts; this item has no backfill. Option b (a per-item extraction marker) needs a migration and is left out.
- **Propose stores a proposal, refuse writes nothing**, both resolving the item, so a workspace with `internal_write` off or at `suggest` is not re-extracted every lease. This replaces the earlier "throw `NotAdmittedError` and hold" wording, so this change no longer uses that error.
- **This change owns the `internal_write` approval handler** (architect round 2, option a). #169 allows one handler per action class, so the handler dispatches on `payload.kind`. A later `internal_write` proposer (for example the AI value writer once #168's hold becomes a proposal) adds its kind to this dispatch instead of registering its own; until then other kinds throw and stay pending. Flagged for the owner: if a shared handler should live in `decisions` instead, that is a later change to #169's registry.

## Wiring

Forms: none. Navigation: none. No UI.

## Access

- Read: the extractor reads only the item it was given, by RLS under the workspace; `findValue` reads rows of the contact.
- Write: the `system` actor inserts `field_values`, `facts` and, under `propose`, `proposals` rows as `mycrm_app` under the workspace policy; on approval the handler writes `field_values` and `facts` on #169's transaction with the approving person as actor; `facts` still only changes `valid_to` and `retired_at`.
- Filter: every query filters `workspace_id` (RLS) and the contact id.
- Volume: at most 5 facts per item and one evidence lookup per fact; no table-wide read.
- Access columns: none new; `subject_type` and `subject_id` stay insert-only.

## Data model

None. No new table or column; existing `facts`, `field_values` and `proposals` rows are untouched. Retention: a fact and its evidence live as long as the contact (migration 0020 and MEM-07); a proposal follows #169.

## Contracts

New exports from `memory`: `extractMailFacts`, `ExtractionUnavailableError`, `registerFactHandler`. Proposal payload `{ kind: "memory.facts", contactId, validFrom, model, facts }`, read only by the handler. The evidence transaction form gains `findValue`. The capture item view gains a received time. `resolveReleasedItem` takes an AI router option; the worker is the only caller. No shared package change, no device API, no extension impact.

## Failure modes

- Provider down, call record failing, memory store failing or a concurrent conflict: no facts, item retried 3 times, then pending until the next lease (fail closed, rule 7).
- Budget cap reached or budget gate unreadable: no provider call, no facts, item resolves with a skipped line.
- Admission refuses (including `unavailable`): no model call or nothing written, item resolves with a skipped line. Admission proposes: one proposal, no fact.
- Approval handler fails (malformed payload, unknown kind, database error): #169 rolls back and the proposal stays pending; a deleted contact ends the proposal with nothing written.
- Invalid or filtered output: nothing written for the dropped parts, code reported without text.
- Database error mid-write or audit actor unset: the whole item rolls back.
- Mail text is never in an error, report line or log; egress rows hold no content (AIR-42).

## Alternatives

- Extract inside the resolver's transaction: couples a slow model call to the record locks; rejected.
- A separate extract queue with its own state column: needs a migration and a new tick; rejected for now.
- Hold the item on a closed budget (architect option b without a marker): every sweep re-claims and re-calls the router per item; rejected.
- Reuse evidence through the pool-form list: it runs its own transaction and cannot see this transaction's rows; rejected for a transaction-form lookup.
- Keep the quote only on the fact: `facts` has no quote column, and ADR-0004 evidence lives in `field_values`.

## Order against other changes

The change us-1003-custom-fields also modifies EVD-71 (it adds `custom.<key>` for person edits and the winner read, and rejects custom fields in the value insert). The two clauses do not conflict (different prefixes; `fact:` is accepted by the value insert and the new lookup only). Build order does not matter; whichever merges second restates EVD-71 with both clauses when it archives. The change us-0702-decision-inbox (#169) provides the proposal insert and the handler registry this change uses, so it is in `Depends on`. Written against #169 as amended by PR #235: the proposal insert requires a non-blank evidence quote (passed as above) and one handler per class (matched by the `payload.kind` dispatch). #199 (merge moves facts) stays in `Depends on` because its issue requires it to land before the first fact writer: a merge built before it would delete the removed contact's extracted facts. This change adds no backfill; the re-derivation that us-0802-merge-moves-facts mentions is not part of it.

## ADR impact

Follows ADR-0004 (evidence, person wins), ADR-0005 (admission), ADR-0006 (bi-temporal), ADR-0007 (router only), ADR-0010 (audit). No new or changed ADR.
