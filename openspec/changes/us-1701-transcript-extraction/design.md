# Design

## Decisions
- **Task.** `memory.extract_transcript` is declared in `memory/tasks.ts` like `memory.extract` (tier small, `autonomy: "internal_write"`, egress data class `transcript`, purpose "Extract facts about meeting attendees"). Input: up to 10 contacts as `{index, name}` (no email, no id) and up to 400 segments as `[position] Speaker: text` lines, each text cut to 500 characters, from the start; the rest is dropped. Segments go in the untrusted `<data>` block; the router's injection guard and email masking apply as for mail. Output: at most 20 facts `{contact, predicate, object, segment, quote, confidence}`; extra keys fail validation.
- **Filter.** A fact is kept only if `contact` and `segment` are known indexes, the mail fact normaliser accepts it, confidence is at least `DEFAULT_CONFIDENCE_THRESHOLD`, and its quote (case-insensitive) occurs in the cited segment's text; one fact per (contact, predicate), first wins. Nothing kept: `done` with no proposal.
- **Contacts.** The contacts function reads the transcript's linked event attendees and `contacts` by lowercased email (same match as `matchedAttendees`), at most 10, ordered by contact id. No linked event or no match: 200 `no_contacts`, no model call.
- **Admission.** `admit` as the caller (`kind: person`) for `internal_write` before the model call and again on the write transaction (as the mail extraction). `refuse`: 403 `not_admitted`, no model call on the first answer. `propose`: one proposal (source type `transcript`, source id the transcript id, evidence quote the first kept quote, which part (a) nulls on delete). `do`: the facts writer (now taking a source type and an optional start second) writes evidence with `start_seconds = floor(segment start)` and the facts.
- **Payload.** `{kind: "memory.transcript_facts", transcriptId, validFrom, model, facts: [{contactId, predicate, object, confidence, position, startSeconds}]}`. No quote, no segment text. `validFrom` is the transcript's `created_at`.
- **Handler.** One query selects the cited segments (`position` and `floor(start_seconds) = startSeconds`) joined to the transcript, `for share`, so a delete waits. The quote is the segment text trimmed and cut to 200 characters. If the transcript or any cited segment is missing the handler writes nothing and throws the stale error with reason `source-removed` (the proposal is rejected with that reason). A fact whose contact is gone is skipped, as for mail.
- **Dedupe.** The unique `(workspace_id, dedupe_key)` index is permanent, so the key carries the previous run: `memory.transcript:<transcriptId>:<prev>` where `prev` is the id of the newest proposal with `source_type = 'transcript'` and that source id (read-only select on `proposals`, `created_at desc, id desc`) or `first`. A pending newest proposal answers 200 `pending_exists` with its id before any model call; two concurrent first runs compute the same key and one proposal results (`on conflict do nothing`). After a reject the newest id changes, so a person can run again.
- **No memory trigger.** The issue asks for a memory-owned trigger deleting transcript quotes from `memory_facts`. No such table exists: `facts` has no quote column and its evidence is a `field_values` row, which MTG-21 already deletes with the transcript. So no migration is shipped; MTG-48 proves no transcript text stays reachable through facts. The ADR-0013 line is in NOTES.md.
- **Errors.** No session 401; viewer 403; non-uuid `:id` 404 before any query; another workspace's or missing transcript 404; transcript purged during the run 404; event or contact purged during the run 200 `no_contacts` (or only the surviving contacts); `refuse` 403. Model `cap_reached`, `budget_unavailable`, `input_invalid`, `invalid_output`, `unknown_task`, `refused_injection`: 200 `skipped` with the code; any other model error and any database error: 503 `unavailable`, nothing written. A validation problem is never a 503.
- **Privacy.** No transcript text, name or email in logs, errors, the egress log or audit; a skip line carries ids and a code only.

## Data model
None. No table, column, trigger or migration. Writes go through the existing facts writer and the decisions proposal store; `memory` only reads `proposals` for the dedupe key.

## Contracts
`POST /transcripts/:id/facts` is new and additive: 200 with `{status: "done", proposal id or null, written count}`, `{status: "no_contacts"}`, `{status: "pending_exists", proposal id}` or `{status: "skipped", code}`. Shared types unchanged; the meetings deps gain an optional `ai` router.

## Failure modes
Model failure or closed cost gate: nothing written, no proposal. Database failure mid-run: the write transaction rolls back (503). Transcript deleted after the model call: evidence or proposal written on that transcript lose their quotes through the part (a) triggers, and at approval the handler finds the transcript gone and writes nothing. A failing check holds the output (fail closed).

## Alternatives
- A partial unique index on pending proposals: rejected, `proposals` belongs to `decisions` and would change its index for one caller.
- Storing the quote in the payload: rejected by the lead, transcript text would outlive the transcript.
- A memory trigger on `transcripts`: rejected, nothing quote-shaped exists in `facts`.

## ADR impact
Follows ADR-0004, ADR-0005, ADR-0007 and ADR-0013 (proposed); ADR-0013 is widened in NOTES.md. No new ADR.

## Access
- Read: members and viewers read facts through the existing routes; transcripts and segments by RLS on `workspace_id`.
- Write: only a member runs the route; facts and evidence by the facts writer as the caller, proposals by the proposal store.
- Filter: every query runs as the session workspace (the workspace transaction helper) and also filters on `workspace_id`.
- Volume: at most 400 segments, 10 contacts and 20 facts per run; the handler reads only cited segments; the newest-proposal select has `limit 1`.
- Access columns: none added; `proposals.evidence_quote` still changes only through the decisions trigger of part (a).
