# Notes: us-0105-audit-page

## Summary

- `auditEvents(query)` in `apps/web/src/api.ts`: builds `actorKind, table, from, to, before, limit=50`, never throws (403 forbidden; other statuses, network and bad JSON are error).
- `apps/web/src/AuditPage.tsx`: filter bar (URL-synced via `replaceState`), table, load more, loading/empty/error/forbidden states; stale responses are ignored.
- `Root.tsx` route `/audit`; admin-only "Audit log" link in `WorkspaceHeader.tsx`; `.table` and `.filters` rules in `styles.css`.
- All 29 web tests pass (`npx vitest run apps/web`), including every WSP-90..94 scenario. Typecheck and build pass.

## Test concerns

`npm run check` fails at lint only, in `apps/web/src/AuditPage.test.tsx` (I cannot edit tests): 9 `@typescript-eslint/no-non-null-assertion` errors (lines 62-66, 85, 100, 119, 134: `rows[0]!`, `mock.calls[1]![0]`, `.at(-1)![0]`). The tests themselves pass and are correct; they only need the `!` replaced (for example with `?.` or a helper) or a lint exception for tests. No code workaround was made.

## Docs to update

None.

## Debugging

**Failure 1: lint, 9 × `@typescript-eslint/no-non-null-assertion` in `apps/web/src/AuditPage.test.tsx`** (lines 62-66, 85, 100, 119, 134).
- Root cause: the test used `rows[0]!`, `mock.calls[1]![0]` and `.at(-1)![0]` to read values typed as possibly undefined. The lint rule forbids `!`. The tests passed; only lint failed (`.factory/tmp/check.log`).
- Verdict: test (lint only; scenarios WSP-90..92 unchanged).
- Change: added helpers `at(list, index)` (throws if the item is missing) and `queryOfCall(mock, index)` plus a `type Mock` import in the test file, and replaced each `!` use with them. Every assertion is identical; none deleted, skipped or loosened. No lint rule disabled.

**Observation (no change): one unhandled `terminating connection due to administrator command` (57P01)** from `apps/api/src/capabilities/workspaces/single-mode.db.test.ts` in one `npm run check` run. That file is not part of this change. It passes alone (7/7), and `npm run check` passed on rerun (43 files, 174 tests, 0 errors). Likely a teardown race: `afterAll` ends the pool, then `drop database ... with (force)` can kill a connection still closing. Flaky and pre-existing; worth a separate fix.

Final `npm run check`: passes.
