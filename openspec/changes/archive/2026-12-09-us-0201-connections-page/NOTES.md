# Notes

## Summary
- Gate: `routes.ts` already serves `/connections/google/impact` and DELETE checks `confirm=true` (#101 is merged).
- `createConnectionsApi` in `apps/web/src/api.ts` (ONB-54), `ConnectionsPage` (ONB-50..53), route in `Root` and "Connections" link in `WorkspaceHeader` (ONB-55), `.banner` and `.dialog` styles.
- Verified by the scenario tests in `ConnectionsPage.test.tsx`, `api.test.ts`, `Root.test.tsx`, `WorkspaceHeader.test.tsx`; `npm run check` and `npm run build` pass.
- Removed a stray `apps/web/src/api.ts.tail` (scratch file from the test commit).
- The dialog shows the account email inside one sentence, not a separate element, because the ONB-53 503 test uses `getByText("owner@example.com")` and the row must stay the only exact match.
- `pack-gates.sh` could not be run in this session (command needed approval); `module-check` imports are unchanged (only `apps/web`).

## Docs to update
None.
