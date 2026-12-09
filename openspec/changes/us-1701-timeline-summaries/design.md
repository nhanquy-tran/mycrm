## Decisions
- Names: `listEventSummaries(pool, workspaceId, eventIds)` (in `meetings`, exported through `index.ts`, returns `Map<eventId, {transcriptId, pointCount, points}>`), `recordsRoutes` (extended with the lookup argument), `TimelineEntryView` (extended in `packages/shared`).
- Enrichment runs after `mergeTimeline`, on the at most `limit` returned `meeting` entries, so order, cursor and `next` do not change. No `meeting` entry in the page: no lookup call.
- One query, one transaction under `withWorkspace`: `distinct on (t.calendar_event_id)` ordered by `t.created_at desc, t.id desc` over `transcripts` joined to `transcript_summaries` on `transcript_id` with `status = 'done'` and `jsonb_array_length(points) > 0`. A newer transcript whose summary is held, claimed or empty is skipped in favour of an older good one. Points are cut to the first 3 in code; `pointCount` is the stored total.
- The entry's event id is the `meeting:<uuid>` id without its prefix. Fields are added only when a summary exists (`transcriptId`, `pointCount`, `points`); otherwise the entry is exactly as REC-73 describes.
- Summary text is data: it is returned as JSON text only and never logged. No quote is stored (#303), so none is returned.
- Fail closed: if the lookup throws, the route answers 503 `{"error":"unavailable"}` with no `entries`; nothing is logged beyond what REC-76 allows. No new status codes: validation answers are unchanged.
- Wiring: `app.ts` passes `listEventSummaries` bound to the pool as the second argument of `recordsRoutes`; omitted (tests, mode without meetings) means no enrichment.

## Wiring
Forms: None.
Navigation: None. No web file changes; see Out of scope.

## Data model
None. No table, column or migration; reads `transcripts` and `transcript_summaries` (owner: meetings) under their existing RLS.

## Contracts
- `TimelineEntryView` `meeting` variant gains optional `transcriptId: string`, `pointCount: number`, `points: { text: string; cites: number[] }[]`. Optional, so older clients ignore them. No device API or extension impact.

## Failure modes
- Summary lookup fails: whole timeline 503, no partial list. Other sources unchanged.

## Alternatives
- Import `meetings` from `records`: rejected, it creates an import cycle (`meetings` uses `existingContactEmails`).
- Join the summaries inside `listMeetings` in `capture`: rejected, `capture` would read `meetings` tables.
- Emit a second entry per summary: rejected, the issue asks for one entry.

## ADR impact
- Follows ADR-0003, 0004 (cites are the evidence of every point), 0010. No new or changed ADR.

## Access
- Read: members and viewers through the existing timeline routes; RLS select on `workspace_id` for both tables.
- Write: None.
- Filter: RLS limits both tables to the workspace; the lookup also passes `workspace_id` and the page's event ids.
- Volume: at most 100 event ids per call (page limit), at most one row per event, at most 10 points each; no aggregation needed.
- Access columns: None changed.
