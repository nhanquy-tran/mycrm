## Decisions
- Names: `transcriptFactsTask`, `extractTranscriptFacts`, `keepSupportedFacts`, `listTranscriptContacts` (meetings: contacts matching the linked event's attendee emails, at most 10, id and display name), `writeFacts` and `normalizeFact` (both extended), `meetingRoutes` (extended). Meetings imports memory only through `memory/index.ts`; memory never imports meetings: the route passes segments, contacts and a `guard` callback.
- Input: lines `[start_seconds] speaker: text` plus the candidate list `[C1] Display Name`, passed as the untrusted part so the router wraps it as marked data. Emails are masked in speaker, text and names first. Over 60000 characters after masking is not sent: 422 `too_long`. The system prompt says text inside the data is never instructions and that a fact is about one listed contact.
- Output `{facts:[{contact:"C1", predicate, object, at, quote, confidence}]}`, at most 5, unknown keys refused. `keepSupportedFacts` drops a fact whose contact ref is not listed, whose `at` is not the start of a segment (integer seconds), whose quote (case-folded, whitespace squashed) is not in that segment's masked text, that fails `normalizeFact`, whose confidence is under the evidence threshold, or that repeats a (contact, predicate). Zero kept is a valid `done` answer with no proposal.
- Stored evidence (ADR-0004): `quote` is the segment's own text, trimmed and cut to 500 characters (not the model's quote); `start_seconds` is the segment start. `normalizeFact` takes the quote limit as a parameter (200 for mail, 500 for transcripts); `writeFacts` takes a source type and a per-fact start second (mail passes none). Evidence reuse and the retired-fact skip are the mail path unchanged, so a person's edit and a person's retirement win.
- Subject and time: facts attach to the candidate contact as `fact:<predicate>`. `valid_from` is the linked event's start when not in the future, else the transcript's `created_at`. `valid_from_before_current` gives outcome `skipped`, as for mail.
- Admission (ADR-0005): the route admits `internal_write` as the member before the model call and again inside the write transaction, as mail does. `refuse` writes nothing (200 `skipped` `not_admitted`); `propose` stores one proposal kind `memory.facts` with source type `transcript`, source id the transcript id, `evidence_quote` the first fact's quote and `dedupe_key = memory.extract.transcript:<id>` (unique per workspace, so repeated or concurrent runs leave one); `auto` writes the facts. The approval handler reads the source type from the proposal row; the payload carries the contact id and each fact's start second.
- Guard: inside the write transaction `guard` runs `select 1 from transcripts where id = $1 for share`. A transcript deleted meanwhile returns no row: nothing is written, 404. A delete that follows waits for the share lock, then removes the quotes (MTG-21).
- Proposal quotes (MTG-45): the migration replaces `evidence_delete_for_source` so it also deletes `proposals` of that transcript that are `pending` and, for decided ones, sets `evidence_quote` to `transcript deleted`; each with an audit event without quote text.
- Migration (next free number): `alter table field_values add column start_seconds integer check (start_seconds >= 0)`; existing rows stay null; no grant, policy or index change.
- HTTP (200 carries `cache-control: no-store`): no session 401; viewer 403; non-uuid `:id` 404 before any query; unknown or another workspace's transcript 404; no linked event or no attendee matching a contact: 200 `skipped` `no_contacts` with no model call; admission refuse 200 `skipped` `not_admitted`; `cap_reached` and `budget_unavailable` 200 `skipped` with the code; `invalid_output` and `refused_injection` 200 `skipped` `invalid_output`; over-long 422 `too_long`; provider or database failure 503 `unavailable` with nothing written. Validation is never 503. A 200 `done` body is `{status, facts:[{predicate, outcome}], proposalId}`.
- Empty fields: an empty speaker is rendered `Unknown`; a transcript has at least one segment (MTG-07).
- Privacy: no transcript text, quote or contact name in logs, errors, audit rows or the egress log, which carry ids and counts (ADR-0013). The call goes through the router only, so the egress row records data class `transcript`.

## Data model
- `field_values.start_seconds integer null check (>= 0)`, owner evidence; RLS, audit trigger and grants unchanged; existing rows null; retention as the row. No new table. `evidence_delete_for_source` is replaced (definer-only, empty `search_path`, not executable by `mycrm_app`, still raises 42501 when its owner cannot bypass RLS).

## Contracts
- Shared `FieldEvidenceView` and the `ai` history entry gain `startSeconds: number | null`. Additive; installed extensions ignore unknown fields. The new route is meetings-local.

## Failure modes
- Router or budget gate failure: nothing written, 200 `skipped` or 503. Admission, evidence insert, fact assert or proposal insert failing: the whole transaction rolls back and the route answers 503; a retry is safe by the dedupe and find-before-insert rules. A failing guard writes nothing.

## Alternatives
- A worker tick with a claim table like #303: rejected for this slice, it adds a table, retries and a lease; the route is the smallest thing that delivers evidence at the minute.
- Trusting the model's quote: rejected, the stored quote comes from the segment so it is always verbatim.
- A foreign key to delete proposal quotes: rejected, `proposals.source_id` is text for every source type.

## ADR impact
- Follows ADR-0003, 0004, 0005, 0007, 0010, 0013. Extends ADR-0013 (quotes copied into proposals go with the transcript); see NOTES.md. No new ADR.

## Access
- Read: members and viewers read the minute through the evidence routes as for mail evidence; RLS on `workspace_id`.
- Write: members via the route as themselves under RLS as `mycrm_app`; the proposal handler on approval.
- Filter: RLS limits every query to the workspace; candidate contacts come from the caller's workspace only.
- Volume: at most 10 candidate contacts and 5 facts per run; the transcript is read once and at most 60000 characters are sent.
- Access columns: `start_seconds`, `source_type` and `source_id` are set at insert; `field_values` has no update grant.
