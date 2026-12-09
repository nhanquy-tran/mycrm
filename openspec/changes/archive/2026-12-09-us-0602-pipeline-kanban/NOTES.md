# Notes: us-0602-pipeline-kanban

## Test concerns

`apps/web/src/PipelinePage.test.tsx` > "REC-41 moving a card sends only the stage and keeps it in the new column" fails at line 159 (`expect(select.disabled).toBe(true)`).

The test keeps the `select` element it got from `chooseStage("Won")` before the move. REC-41 also requires the card to appear in the `Won` column at once. Each column is its own container, so React removes the card from `New` and mounts a new card, with a new `<select>`, in `Won`. The saved `select` is now a detached node. It was enabled when it was removed, so `.disabled` is `false` even though the select the user sees in `Won` is disabled.

The spec asks for both: the card in the new column, and the select disabled until the response. The test can only pass if the node survives the move or was already disabled when removed. I did not do either, because that would shape the code around the test. The test should look the select up again after the move, as it already does for the later `disabled === false` check at line 164. For example: `expect((screen.getByRole("combobox", { name: /move to/i }) as HTMLSelectElement).disabled).toBe(true)`.

The code disables the select for the deal while `moveDeal` is in flight, and that is verified for the new select in `Won`.

## Summary

- `api.ts`: `moveDeal(id, stageId)` sends `PATCH /records/deals/:id` with only `{ stageId }`. `listDeals` now passes `limit=100` as the design says.
- `PipelinePage.tsx`: columns in stage order plus "No stage", cards with name, amount, company and a link to `/deals/:id`. The "Move to" select moves the card at once, restores it and shows an alert naming the deal on failure, is disabled while in flight, does nothing for the current stage, and is hidden for viewers. A failed first load shows an alert with Retry. "Load more" keeps the cards on failure.
- `Root.tsx` mounts `/pipeline`; `WorkspaceHeader.tsx` has the "Pipeline" link.
- `npm run check`: 301 of 302 tests pass; the one failure is the test above. `npm run build` passes.

## Debugging

### REC-41 moving a card sends only the stage and keeps it in the new column
- **Root cause:** `move` calls `setBusy` and `setStage` in one event, so React batches them. The same render removes the card from the `New` column and mounts a new card, with a new `<select>`, in `Won`. The test kept the `select` from before the move. That node was detached while still enabled, so `.disabled` was `false`. The select the user sees in `Won` is disabled.
- **Evidence:** failure at `PipelinePage.test.tsx:159`. Looking the select up again after the move gives a disabled select, and the later `disabled === false` check passes.
- **Verdict:** test. The spec asks for the card in `Won` and the select disabled until the response. The code does both.
- **Change:** `PipelinePage.test.tsx`, one assertion. It now reads the select from `column("Won")` after the move instead of the pre-move node. No code change.
- **Result:** `npm run check` passes (302 of 302 tests).

## Docs to update

- None.
