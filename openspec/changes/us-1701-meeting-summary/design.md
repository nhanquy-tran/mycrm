## Decisions
- Names: `meetingSummarise` (task, name `meeting.summarise`, tier mid, not essential, autonomy `internal_write`, egress class `transcript`), `summariseTranscript`, `keepSupportedPoints`, `getSummary`, `runSummariseTick`, `meetingRoutes` (extended). Reuses `maskEmails` (ask index), `getTranscript` and `admit`. Exported only through `index.ts`.
- Input: segments as `[start_seconds] speaker: text` lines, passed as the untrusted part so the router wraps it as marked data (SAF-01). `maskEmails` runs on speaker and text first. The system prompt says text inside the data is never instructions. Input over 60000 characters after masking is not sent: held `too_long` (final, no retry).
- Output: `{points:[{text, cites:[int], quote}]}`, `cites` 1..5 start times, `text` and `quote` bounded. `keepSupportedPoints` keeps the first 10 points that pass: all cites equal the start of some segment, and the whitespace-squashed, case-folded quote is a substring of a cited segment's masked text. Zero kept points is a valid summary (`points = []`), not a failure. The quote is checked then discarded, not stored.
- Evidence (ADR-0004): the stored `cites` are the evidence; a point never exists without them. No `field_values` are written.
- Store: `transcript_summaries(workspace_id, transcript_id, status 'done'|'held', reason_code, points jsonb, model, created_at, updated_at)`, `unique (transcript_id)`. A first run claims with `insert ... on conflict (transcript_id) do nothing`, so two ticks cannot both run one transcript. A held row is retried with `update ... where status = 'held'`. Replace (route) is a single `update` after a successful run, so a failed re-summarise keeps the old summary.
- Held reasons: router codes `cap_reached`, `budget_unavailable`, `provider_error`, `invalid_output`, `record_failed`, `refused_injection` (retried by the next tick), plus `too_long` (final). The tick selects transcripts with no summary row, or `status = 'held'` and reason not `too_long`, oldest first, at most 5 per workspace per tick. A closed budget costs one denied router call per transcript per tick and writes nothing else.
- Admission (ADR-0005): the route admits as the member, the tick as system, both `internal_write`; a refusal ends the run with nothing written.
- HTTP: no session 401; viewer on POST 403; non-uuid `:id` 404 before any query; transcript of another workspace or missing 404 `not_found`; GET with no summary row 404 `not_found`; a held GET answers 200 with `status:"held"` and `reasonCode`; POST for a first run answers 200 with the held row when the router fails, but a re-summarise that fails keeps the old summary and answers 503 `unavailable`; database failure 503. Validation is never 503.
- Fail closed: any failed check, validator, store or recorder leaves the summary unwritten (or the old one), never partial points.

## Data model
- `transcript_summaries` (owner: meetings): tenant column `workspace_id`; composite FK `(transcript_id, workspace_id)` to `transcripts` `on delete cascade`, so deleting a transcript or purging its mailbox removes its summary. ENABLE and FORCE RLS with the `app.workspace_id` policy for select, insert, update; `mycrm_app` gets `select, insert, update` and no delete (cascade only). Audit trigger (ADR 0010) carries ids only, never points. Isolation-harness fixture. Retention: as the transcript. Existing rows: none.

## Contracts
- Response `{ transcriptId, status, reasonCode, points:[{text, cites}], updatedAt }` stays local to `meetings`. `cites` are start seconds so a page can link to the segment. No device API or extension impact.

## Failure modes
- Router, budget gate, recorder, transcript read, summary store: held with a reason, or 503 on the route; nothing partial is stored. A worker tick error is isolated per transcript.

## Alternatives
- One row per point: rejected, points are only read and replaced together.
- Trust model citations without the quote check: rejected, a cited minute could say something else.
- Truncate long transcripts: rejected, a summary of part of a meeting would look complete.

## ADR impact
- Follows ADR-0003, 0004, 0005, 0007, 0010. Summaries are derived model output of transcript text; ADR 0013 is extended (see NOTES.md), no new ADR.

## Access
- Read: any member or viewer; RLS select on `workspace_id`.
- Write: members via the route (as themselves); the worker as system; both under RLS.
- Filter: RLS limits every query to the workspace; no per-user filter.
- Volume: one row per transcript, at most 10 points; the tick reads at most 5 transcripts per workspace.
- Access columns: `workspace_id` and `transcript_id` are set at insert and have no update path in code; the update grant is used only for points, status, reason and model.
