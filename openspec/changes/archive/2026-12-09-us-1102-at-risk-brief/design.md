## Decisions

- Thresholds are constants: no activity for 14 days, stage unchanged for 21 days. Activity = latest of a note on the deal, a completed task on the deal, released mail from the deal's contact email, a confirmed meeting with that email as attendee; none at all falls back to the deal's `created_at` with `lastActivity: null`.
- "Stage unchanged" is measured from `deals.updated_at` (no stage-change timestamp exists; adding one needs a migration). Any edit resets it; accepted and stated here.
- Reason codes: `no_activity`, `stage_stale`, `overdue_tasks` (an open task of the deal with `due_at < now()`). A deal with no code is not listed. Order: most codes first, then oldest last activity, then id. At most 20 deals; sentences for the first 10 only, the rest use the rules sentence.
- Needs-today tasks: open (`completed_at is null`) with `due_at` before the end of today (UTC), overdue first, then by `due_at, id`; at most 50.
- Candidates: `listBriefSignals` selects in SQL only deals that could carry any reason: `updated_at` older than 21 days, OR an open task of the deal with `due_at < now()`, OR record activity (latest note on the deal or completed task of the deal) older than 14 days, or none and `created_at` older than 14 days. Mail and meetings can only clear `no_activity`, never the other two codes, so they are read after the cap without hiding a deal.
- Candidate order is by risk, not `updated_at`: number of SQL-known codes (`stage_stale`, `overdue_tasks`) descending, then oldest record activity, then id. At most 200 candidates; when more match, the response sets `truncated: true` so the cut is visible, never silent.
- Mail and meetings are read (limit 1 each) only for candidates whose record activity is stale, with at most 8 reads in flight. Contact emails come from `listBriefSignals` lower-cased and trimmed; a null or empty email skips both reads (activity from records only). Any one read failing answers 503 (BRF-08).
- AI task `explain-risk`: tier small, not essential, autonomy `read`, data class `crm_record`. Input is deal name, stage name, reason codes, day counts and the last activity kind and date. **No mail or note text and no email addresses are sent.** Output `{sentence, cites}` where `cites` must equal the supplied last-activity kind and date (or `none`); a mismatch is `invalid_output`.
- Evidence (ADR-0004): the sentence is a display value, not stored, so no ledger row; it still cites its source activity in the response.
- Failure of the AI (any `AiError`, thrown error, cap reached) never fails the brief: that deal gets a deterministic sentence built from the codes and `reasonSource: "rules"`. Unvalidated model text is never returned.
- Failure of a data read (database, capture reads) answers 503: a failed mail read must not make a deal look inactive.
- Routes: no session 401; any workspace member may read; database or capture failure 503; no params, so no 400/404.
- Module rule: `briefs` reads records and capture only through their `index.ts`; it owns no table.

## Lead decisions

- Candidate cap (architect finding on PR #198): the cap stays at 200 to bound capture reads; the filter covers every reason and the cut is reported with `truncated` instead of raising or removing the cap. The web page (#189) may show "more deals may be at risk" when it is true. No owner decision needed beyond this.
- Scenario budget: the mismatched-citation check moved from its own BRF-06 scenario into the BRF-07 failure scenario, to make room for the candidate-cap scenario within 12.

## Data model

None. No table, no migration. Reads `deals`, `pipeline_stages`, `companies`, `tasks`, `notes` (owner records), released mail and calendar events (owner capture) as the workspace under RLS.

## Contracts

Three new view types in `packages/shared`, additive. Response of `GET /briefs/today`: `{ generatedAt, truncated, tasks: BriefTaskView[], atRisk: AtRiskDealView[] }` (`truncated` is a boolean); `AtRiskDealView = { id, name, stageName, companyName, amount, reasons[], lastActivity: {kind, at} | null, reason, reasonSource: "ai" | "rules" }`. Each task in `tasks` is { id, title, dueAt, dealId, contactId, companyId }: dueAt an ISO time (never null, since only tasks with a due time are listed) and exactly one of the three link ids set, the others null (the tasks table allows one link). The web page (#189) reads these names. No installed-extension impact.

## Access

- Read: any member of the workspace; RLS on every table read.
- Write: none.
- Filter: the workspace set by `withWorkspace`; no per-user filter yet.
- Volume: candidate deals capped at 200 (cut reported by `truncated`) and tasks at 50 in SQL; the candidate filter and its risk order run in SQL.
- Access columns: none.

## Failure modes

- Database read fails: 503, nothing partial.
- Mail or meeting read fails: 503 (a failed read must not make a deal look inactive or active).
- More than 200 candidates: the first 200 by risk are evaluated and `truncated` is true.
- Router returns an error, times out, hits the cost cap or returns invalid output: rules sentence for that deal.
- Null or empty names, stage or company: returned as null; the rules sentence uses the deal name only.

## Alternatives

- Store reasons in a table updated by the worker: faster reads, but new stored AI text needs evidence rows, retention and an ADR; not needed for a list of at most 10 sentences.
- Let the AI choose the at-risk deals: not reproducible, and fails open when the AI is off; rules first, as the issue says.

## ADR impact

Follows 0004 (sentence cites its activity), 0005 (read only), 0007 (model call through the router), mail is data (no mail text sent). No new ADR.
