## ADDED Requirements

### Requirement: MTG-57 Event summaries are read for a set of calendar events
`listEventSummaries` SHALL return, for each given calendar event id, the newest transcript linked to it (by `created_at`, then id) whose summary has status `done` and at least one point, with the transcript id, the stored point count and the points (`text`, `cites`). It MUST skip a newer transcript whose summary is held, claimed or empty, MUST return nothing for another workspace's events or with no workspace set, and MUST NOT run a query for an empty id list.

#### Scenario: MTG-57 the newest good summary wins and others are skipped
- **GIVEN** an event with an older transcript whose summary is `done` with 4 points, a newer one whose summary is `held`, and a second event whose only summary is `done` with 0 points; and an event in workspace B with a good summary
- **WHEN** it is called as workspace A with the two events' ids, as A with B's event id, and with no workspace set
- **THEN** only the first event is returned, with the older transcript's id, `pointCount` 4 and its points; the others return nothing
- Test: `apps/api/src/capabilities/meetings/event-summaries.db.test.ts`
