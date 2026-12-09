# Notes

Docs to update: none.

Order: builds after #173 (the `memory` capability and `facts` table). The `memory` spec is created when #173 archives; this delta is ADDED to it.

## Summary

- API: `listFactsPage` (`memory/facts-read.ts`) and `factsRoutes` (`memory/facts.routes.ts`), exported from `memory/index.ts` and mounted in `app.ts`. Added the `invalid_cursor` code to `MemoryErrorCode`.
- Shared types `FactEntry`, `FactsPage` (already in place from the test commit).
- Web: `createFactsApi` in `api.ts`, `FactsPanel.tsx`, mounted in `ContactDetail` and `CompanyDetail`; `facts` prop passed from `Root` (default real client) through `ContactsPage` and `CompaniesPage`.
- Verified by: MEM-20..22 in `facts-read.db.test.ts` and `facts.routes.test.ts`; MEM-23 in `api.test.ts`; MEM-24, MEM-25 in `FactsPanel.test.tsx`; MEM-26 in `FactsWiring.test.tsx`.

## Test concerns

`apps/web/src/SourcePopover.test.tsx` > "EVD-57 a failed load shows Retry, and Escape closes" now fails (the only failing test in `npm run check`). It renders `Root` at `/contacts/<id>` without a `facts` prop, so Root uses the real facts client, whose `fetch` fails in jsdom. The `FactsPanel` then shows its required alert ("We could not load facts.", MEM-24), and the test's `screen.findByRole("alert")` picks that alert instead of the source popover's one, so it never sees the evidence quote after Retry.

The panel behaviour is what the spec asks for (an alert with Retry on failure), and I cannot edit the test. The likely fix is in the test: pass a fake `facts` client (for example `{ list: async () => ({ kind: "ok", value: { items: [], next: null } }) }`) to `Root` in `open()` in `SourcePopover.test.tsx` (and any similar helper that opens a detail view with the default facts client), or scope the alert query to the popover. I did not work around it in the code.

## Debugging

- **Failure:** `SourcePopover.test.tsx` > "EVD-57 a failed load shows Retry, and Escape closes".
- **Root cause:** the test's `open()` renders `Root` without a `facts` client, so the real client runs and fails in jsdom. `FactsPanel` correctly shows its MEM-24 alert, and `screen.findByRole("alert")` then picks that alert instead of the source popover's.
- **Evidence:** the DOM dump in `check.log` has both alerts ("We could not load the source." and "We could not load facts."). The test passes once the facts client is faked.
- **Verdict:** test (setup data). The panel behaviour matches the spec.
- **Change:** `open()` in `apps/web/src/SourcePopover.test.tsx` passes a fake `facts` client that returns an empty page. No assertion was changed. `ContactsPage.test.tsx` was not failing.
