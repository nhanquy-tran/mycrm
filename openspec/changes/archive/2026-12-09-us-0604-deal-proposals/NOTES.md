# Notes

## Docs to update
None.

## Summary
- Migration `0039_deal_threads.sql` (table, RLS, audit trigger); `listRecentBusinessItems` in capture; `records/deal-propose.ts` with task `deal.propose`, `proposeDeals`, `runDealProposeTick`, `createDealFromProposal`; handler registered in `apps/api/src/main.ts`; worker job `deal-propose` through the new `@mycrm/api/records` export.
- Verified by `deal-propose.test.ts` (REC-81) and `deal-propose.db.test.ts` (REC-80, 82-88, real Postgres) plus the isolation fixture; `npm run check` and `npm run build` pass.
- Not run: `.factory/core/scripts/pack-gates.sh` and `module-check.mjs` (both needed approval in this session).
- The candidate list takes the newest 50 released items; already-examined items are skipped after that list is taken, so with more than 50 items in 7 days older ones wait until newer ones age out (as the design specifies).

## Debugging
- **DEC-17 the route renders the autonomy page** (`apps/web/src/Root.test.tsx`): failed once in the gate with "Unable to find an accessible element with the role radio".
  - Root cause: a race in the test. `AutonomyPage` shows the read-only text immediately, but the radios render only after `autonomy.list()` resolves. `findByText` can return before that, so the synchronous `getAllByRole("radio")` saw none under load.
  - Evidence: the test passes alone (22/22 in `Root.test.tsx`), and no US-0604 file touches the web app.
  - Verdict: test. Change: `getAllByRole("radio")` became `await findAllByRole("radio")`. The assertion is unchanged.
  - `npm run check` passes: 187 files, 838 tests.

## Note for the lead
A pending proposal's evidence quote holds at most 200 characters from a released mail. The mailbox purge (US-0304, `capture/purge.ts`) deletes only `held` items, and `deal_threads` rows come from released items, so the cascade from `capture_items` fires only when the workspace is deleted, which removes the proposal too. Nothing is left behind today; if a later change purges released mail, it should also reject or redact pending proposals with that `source_id`.
