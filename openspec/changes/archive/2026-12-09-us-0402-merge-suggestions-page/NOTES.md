# Notes

## Summary
- `createMergeSuggestionsApi` (apps/web/src/api.ts): list/scan/accept/reject, status mapping to ok/gone/conflict/error, never throws. Verified by the ENT-55 test in api.test.ts.
- `MergeSuggestionsPage`: list with reason, score and kept contact, scan, one-click merge/reject, load more, viewer without controls (ENT-50 to ENT-54 in MergeSuggestionsPage.test.tsx).
- `Root` route `/merge-suggestions` and header link "Merge suggestions" (ENT-55 in Root.test.tsx).
- `npm run check` and `npm run build` pass.

## Docs to update
- None.
