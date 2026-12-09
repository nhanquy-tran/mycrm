## Decisions
- Names: `meetingSummarise` (task, name `meeting.summarise`, tier mid, not essential, autonomy `internal_write`, egress class `transcript`), `summariseTranscript`, `keepSupportedPoints`, `getSummary`, `runSummariseTick`, `meetingRoutes` (extended). Reuses `maskEmails` (ask index), `getTranscript` and `admit`. Exported only through `index.ts`.
- Input: segments as `[start_seconds] speaker: text` lines, passed as the untrusted part so the router wraps it as marked data (SAF-01). `maskEmails` runs on speaker and text first. The system prompt says text inside the data is never instructions. Input over 60000 characters after masking is not sent: held `too_long` (final, no retry).
- Output: `{points:[{text, cites:[int], quote}]}`, `cites` 1..5 start times, `text` and `quote` bounded. `keepSupportedPoints` keeps the first 10 points that pass: all cites equal the start of some segment, and the whitespace-squashed, case-folded quote is a substring of a cited segment's masked text. Zero kept points is a valid summary (`points = []`), not a failure. The quote is checked then discarded, not stored.
- Evidence (ADR-0004): the stored `cites` are the evidence; a point never exists without them. No `field_values` are written.
- Store: `transcript_summaries(workspace_id, transcript_id, status 'claimed'|'done'|'held', reason_code, attempts int not null default 0, points jsonb, model, created_at, updated_at)`, `unique (transcript_id)`. Copies the `deal_threads` claim pattern (`state = 'claimed'`, `attempts`).
- Claim and result are two short transactions, so no connection or row lock is held across the model call. Transaction 1 claims and commits: `insert ... status 'claimed' on conflict (transcript_id) do update set status = 'claimed', updated_at = now()` guarded by `where` the existing row is `held` (tick: attempts below 3 and reason not `too_long`; route: any attempts), or `claimed` with `updated_at` older than 10 minutes (the lease), or `done` (route only). A claim that returns no row means another run owns it and this run stops. The claim returns the prior status. Transaction 2, after the call, writes `done` with the points and `attempts = 0`, or on failure `held` with the reason and `attempts + 1` (as `recordFailure` does in `deal_threads`); a failed re-summarise of a `done` row restores `done` and leaves the old points. A worker crash leaves a `claimed` row that the tick takes again after 10 minutes. Points are returned only when `status = 'done'`.
- Held reasons: router codes `cap_reached`, `budget_unavailable`, `provider_error`, `invalid_output`, `record_failed`, `refused_injection` (retried by the next tick up to 3 attempts), plus `too_long` (final). Each failure counts one attempt; a held row at 3 attempts is final like `too_long`, so a transcript the model keeps answering badly costs at most 3 paid calls. A person re-summarising through the route resets `attempts` to 0. The tick selects transcripts with no summary row, or `held` with attempts below 3 and reason not `too_long`, or `claimed` with `updated_at` older than 10 minutes, oldest first, at most 5 per workspace per tick. A closed budget costs one denied router call per transcript per tick and writes nothing else.
- Admission (ADR-0005): the route admits as the member, the tick as system, both `internal_write`; a refusal ends the run with nothing written.
- Tick workspaces: `list_summary_workspaces()`, a `meetings`-owned security-definer function returning workspace ids only (`search_path ''`, revoke from public, grant to `mycrm_app`, raises 42501 when the caller does not bypass RLS, as in migration 0044). It returns distinct workspaces with a transcript that is eligible by the rule above, so a workspace with uploaded transcripts and no mailbox is covered; it reads no other capability's table. The tick then works each transcript under `withWorkspace(..., system)`, one transaction per step. The worker imports it as `@mycrm/api/meetings` (new export in `apps/api/package.json`) and passes the `ai` router it already builds.
- HTTP: no session 401; viewer on POST 403; non-uuid `:id` 404 before any query; transcript of another workspace or missing 404 `not_found`; GET with no summary row 404 `not_found`; a held GET answers 200 with `status:"held"` and `reasonCode`; POST on a fresh `claimed` row (updated within 10 minutes) answers 409 `in_progress` with no model call; POST on a `held` row or a stale claim runs again and answers 200 with `done` or with the new held row; POST for a first run answers 200 with the held row when the router fails, but a re-summarise of a `done` summary that fails keeps the old summary and answers 503 `unavailable`; GET on a `claimed` row answers 200 with `status:"claimed"` and no points; database failure 503. Validation is never 503.
- Fail closed: any failed check, validator, store or recorder leaves the summary unwritten (or the old one), never partial points.

## Data model
- `list_summary_workspaces()` (owner: meetings), security definer, ids only.
- `transcript_summaries` (owner: meetings): tenant column `workspace_id`; composite FK `(transcript_id, workspace_id)` to `transcripts` `on delete cascade`, so deleting a transcript or purging its mailbox removes its summary. ENABLE and FORCE RLS with the `app.workspace_id` policy for select, insert, update; `mycrm_app` gets `select, insert, update` and no delete (cascade only). Audit trigger (ADR 0010) carries ids only, never points. Isolation-harness fixture. Retention: as the transcript. Existing rows: none.

## Contracts
- Response `{ transcriptId, status, reasonCode, points:[{text, cites}], updatedAt }` stays local to `meetings`. `cites` are start seconds so a page can link to the segment. No device API or extension impact.

## Failure modes
- Router, budget gate, recorder, transcript read, summary store: held with a reason, or 503 on the route; nothing partial is stored. A crash between the two transactions leaves a `claimed` row that the tick retakes after 10 minutes. A worker tick error is isolated per transcript.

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
- Volume: one row per transcript, at most 10 points; the tick reads at most 5 transcripts per workspace, and each transcript is tried at most 3 times.
- Access columns: `workspace_id` and `transcript_id` are set at insert and have no update path in code; the update grant is used only for points, status, reason and model.
