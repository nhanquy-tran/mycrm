## Docs to update
- None.

## Summary
- `listEventSummaries` (meetings): one `distinct on` query under `withWorkspace`; MTG-57 by `event-summaries.db.test.ts`.
- `timeline.ts`: enrichment after the merge, first 3 points, 503 on lookup failure (existing catch); MTG-58..61 by the two `timeline-summaries` tests.
- `recordsRoutes` takes the lookup; `app.ts` passes it bound to the pool.
- `npm run check` and `npm run build` pass. `pack-gates.sh` was not run (the shell refused it).

## Notes
- Issue #306 names `apps/web/src`; no timeline page or meeting page exists in the web app, so the change is API-only and the entry carries what a page needs (`transcriptId`, cites). The page belongs to a later issue.
