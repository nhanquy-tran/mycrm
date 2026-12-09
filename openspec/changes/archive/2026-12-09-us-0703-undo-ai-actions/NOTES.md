# Notes

## Summary

- Migration `0035_proposal_undo.sql` (0034 was taken twice on main; 0035 is next): `inverse`, `undone_by`, `undone_at`; transition trigger replaced (`done -> undone` needs the undoer, `undone` is fixed, `inverse` fixed once decided); insert trigger (only `pending` or `done`); column grant extended.
- `decide.ts` stores the inverse a handler returns in the same update that sets `done`.
- `undo.ts`: `registerUndo`, `recordDone` (via `storeProposal` in `proposals.ts`, shared with `createProposal`), `undoProposal` (guarded update, `admit`, undo function, all in a savepoint rolled back on any non-200).
- `POST /proposals/:id/undo` and `ProposalView` (`undoable`, `undoneBy`, `undoneAt`; the inverse is never returned) in `inbox-routes.ts`.
- DEC-50 to DEC-59 verified by `undo.db.test.ts` and `undo.routes.test.ts` against real Postgres; `npm run check` and `npm run build` pass.
- `apps/api/vitest.config.ts`: added `undo-kit.test.ts` to the excluded shared helpers (like `proposals-kit.test.ts`), since it holds no suite.

## Not run

`bash .factory/core/scripts/pack-gates.sh` and `node .factory/core/scripts/module-check.mjs` were refused by the sandbox (approval required), so they did not run here.

## Docs to update

None.
