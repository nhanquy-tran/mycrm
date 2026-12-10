## Summary
- `apps/web/src/api.ts`: `createMeetingsApi` / `MeetingsApi` (result kinds `ok`, `unauthenticated`, `notFound`, `inProgress`, `invalid`, `unavailable`). Segments follow `nextAfter` pages.
- `apps/web/src/MeetingPage.tsx`: list with upload (members and admins only) at `/meetings`, detail at `/meetings/:id` with clickable points that scroll to and highlight the cited segments, and Summarise / Summarise again.
- Styles `.points`, `.segment`, `.segment.cited`; route in `Root.tsx`; nav item in `WorkspaceHeader.tsx`; "Meetings" link on the deal page.
- Verified by `MeetingPage.test.tsx` (MTG-49 to MTG-55) and `Root.test.tsx` (MTG-56). `npm run check` and `npm run build` pass.

## Differences from the spec text
- The design says segment field `startSeconds`. The merged API (`SegmentView` in `meetings/store.ts`) and the tests use `start_seconds`, so the client follows main.

## Docs to update
- Feature map F-17: the completion review marks the page part built after merge.
