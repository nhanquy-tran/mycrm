# Notes

- Docs to update: none.
- Build after #169 and its evidence-quote amendment (PR #235, branch spec/169-amend) are merged; the page reads the quote from the proposal view.

## Summary

Web-only change, no API, table or migration.

- `api.ts`: `createProposalsApi` (list with status=pending, limit and cursor; decide POST approve/reject). Answers ok only for a 200 with a well-formed body (rows need a non-blank `evidenceQuote`); anything else is `{ kind: "error" }`, never thrown. Verified by DEC-40.
- `InboxPage.tsx`: rows (class, summary, quote in a `blockquote` as text, source), Load more with de-duplication, browser class filter that drops hidden rows from the selection, select all, batch approve/reject limited to 50 with a single in-flight request, per-row outcomes, load/batch/empty/viewer states. DEC-41 to DEC-46.
- `WorkspaceHeader.tsx`: "Inbox" link with the pending count (list limit 100, "99+" at 100, plain "Inbox" for 0 or failure) for members and admins only; re-read when `inboxVersion` changes. DEC-47.
- `Root.tsx`: `/inbox` route, default proposals client, `Shell` passes the client and an on-decided callback that bumps the header's `inboxVersion`. DEC-47, DEC-48.

## Notes for review

- Class filter options use the `label` attribute with no text content, so the label "Move stage" or "Delete" appears once as text on the page (DEC-41 uses `getByText`).
- `npm run check` and `npm run build` pass. `bash .factory/core/scripts/pack-gates.sh` was blocked by the sandbox permission prompt, so it was not run.
