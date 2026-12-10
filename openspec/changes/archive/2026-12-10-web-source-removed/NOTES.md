## Test concerns

- `apps/web/src/api.test.ts` "DEC-40 the client maps answers and fails safe" (line ~52) is ordered wrongly. The fetch mocks are queued: ok page, **503**, null-quote row, blank, number, missing, offline. The assertions run: ok page, then the **null-quote row** `ok` expectation, then four errors. So the second `api.list()` gets the 503 and returns `error`, not `ok`. Either the 503 error assertion must come before the null-row assertion, or the 503 mock must move after the null-row mock (and the error count adjusted: 503, blank, 7, missing, offline = 5 errors, the test has 4). I did not work around it in code.

## Summary

- `api.ts`: proposals row check accepts `evidenceQuote === null`, still rejects blank, non-string and missing.
- `SourcePopover.tsx`, `ValueHistoryPanel.tsx`, `InboxPage.tsx`: a null quote renders `<p className="muted">Source removed</p>`, no blockquote.
- Verified by CAP-90, CAP-92, CAP-94 tests (pass). DEC-40/CAP-93 in `api.test.ts` is blocked by the concern above. Every other test passes.

## Debugging

- **DEC-40 the client maps answers and fails safe** (`apps/web/src/api.test.ts`, line 52)
  - Root cause: the test's assertions skipped the 503 answer. Mocks were queued ok page, 503, null-quote row, blank, number, missing, offline (7 lists), but the assertions went ok page, null-quote `ok`, then four errors, so the null-row assertion consumed the 503 response.
  - Evidence: the scenario THEN reads "ok with the rows and cursor, an error for the 503, ok with the null-quote row, then four errors"; received `{ kind: "error" }` at line 52. The code in `api.ts` was correct.
  - Verdict: test.
  - Change: added one `expect(await api.list()).toEqual({ kind: "error" });` for the 503 before the null-row assertion. Nothing removed or loosened.
- `npm run check` passes (238 files, 1023 tests).

## Docs to update (after merge)
- `docs/product/feature-map.yml`: US-0302 row once #287, #314 and this change are built (not edited in the spec PR).
