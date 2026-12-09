# Notes

## Summary
- `api.ts`: `createRecordsApi` now implements stages (limit=100), deals and tasks calls (list, get, create, update); results map to ok, not_found or error and never throw (REC-31).
- `DealsPage.tsx` (list, detail, create, edit; REC-30 to REC-32) and `TasksPage.tsx` (list with done toggle, create, edit; REC-33, REC-34).
- `Root.tsx` routes and `WorkspaceHeader.tsx` links (REC-35); viewers get no New, Edit or done controls.
- Verified by the web tests named for each requirement; `npm run check` and `npm run build` pass.

## Design deviation
- The task form's target select lists records of all three kinds in option groups, and options not matching the chosen kind are disabled. The REC-34 test expects a contact option to exist while the kind is still Deal, so the list cannot be filtered by kind.

## Docs to update
- None.
