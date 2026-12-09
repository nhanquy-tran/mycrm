## Summary

Added `createBriefApi` (BRF-13), `BriefPage` at `/` (BRF-10..12), the header "Brief" link (BRF-14) and the WSP-33 home heading. Each scenario is verified by the named test in `BriefPage.test.tsx`, `api.test.ts`, `WorkspaceHeader.test.tsx` and `Root.test.tsx`.

## Test concerns

- `apps/web/src/Root.test.tsx` "WSP-35 a failed sign-out shows an error and stays signed in" renders `Root` at `/` without a `brief` prop. `/` now renders `BriefPage`, whose real client fails in jsdom, so a second `role="alert"` ("We couldn't load your brief.") appears and `findByRole("alert")` returns it instead of the sign-out alert. Only WSP-33 was updated to pass a `brief` stub. The fix is a test change: pass a stubbed `brief` in WSP-35 (and any other `/` test), or render at another path such as `/tasks`. I did not work around it in the code. `npm run check` fails only on this test (608 of 609 pass).

## Docs to update

- `docs/product/feature-map.yml`: set US-1101 status after the build (the completion review adds it).
- Follow-up for the lead: a proposals count on the brief once proposals are stored (not in #188's API).

## Debugging

**WSP-35 a failed sign-out shows an error and stays signed in** — verdict: **test**.
- Root cause: `/` now renders `BriefPage`. The test rendered `Root` without a `brief` prop, so the real client ran in jsdom and failed. That added a second `role="alert"` ("We couldn't load your brief."), and `findByRole("alert")` found multiple elements. The code is correct.
- Evidence: `.factory/tmp/green.log` ("Found multiple elements with the role alert") and `## Test concerns` above.
- Change: `apps/web/src/Root.test.tsx` WSP-35 passes a stubbed `brief` (same as WSP-33). The assertions are unchanged.
- Also fixed a formatting typo in `apps/web/src/Root.tsx` (`defaultFirstValue` assignment was missing a space).
- `npm run check`: 135 files and 609 tests pass; lint and typecheck clean.
