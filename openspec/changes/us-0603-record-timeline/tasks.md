## 1. Shared
- [ ] 1.1 `TimelineEntryView` in `packages/shared/src/records.ts`.

## 2. Sources
- [ ] 2.1 `listReleasedMail` in `capture`, exported from its `index.ts`; it matches the normalised sender address (bare or `Name <addr>`), as in design.md.
- [ ] 2.2 `listRowChanges` in `audit`, exported from its `index.ts`.
- [ ] 2.3 Notes read in `records` (its own table).

## 3. Routes
- [ ] 3.1 `apps/api/src/capabilities/records/timeline.ts`: three GET routes, cursor, `mergeTimeline`, error mapping; mount in `recordsRoutes`.

## 4. Tests
- [ ] 4.1 `apps/api/src/capabilities/records/timeline.test.ts` (stubbed sources) and `apps/api/src/capabilities/records/timeline.db.test.ts`, titles as in the spec.
