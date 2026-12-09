## 1. Shared
- [ ] 1.1 Add the optional summary fields to the `meeting` variant of `TimelineEntryView` in `packages/shared/src/records.ts`.

## 2. Meetings
- [ ] 2.1 `listEventSummaries` in `meetings`, exported from its `index.ts`. Test: `apps/api/src/capabilities/meetings/event-summaries.db.test.ts`.

## 3. Records
- [ ] 3.1 Enrichment after the merge in `timeline.ts`; 503 on failure. Tests: `apps/api/src/capabilities/records/timeline-summaries.test.ts` and `apps/api/src/capabilities/records/timeline-summaries.db.test.ts`.
- [ ] 3.2 `recordsRoutes` takes the lookup; `app.ts` passes it.
