# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/decisions/undo.db.test.ts` (real Postgres, app role): DEC-50 to DEC-53, DEC-55, DEC-56, DEC-58.
- [ ] 1.2 `apps/api/src/capabilities/decisions/undo.routes.test.ts` (through `createApp`): DEC-54, DEC-57, DEC-59.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_proposal_undo.sql` (next free number): columns, replaced transition trigger, insert trigger, extended grant.
- [ ] 2.2 Extend the `proposals` fixture in `packages/db/src/isolation.db.test.ts` if it lists columns.

## 3. Shared types

- [ ] 3.1 `packages/shared/src/index.ts`: extend `ProposalView`.

## 4. API

- [ ] 4.1 In `apps/api/src/capabilities/decisions/`: store the inverse a handler returns, `registerUndo`, `recordDone`, `undoProposal`, the `POST /proposals/:id/undo` route, exports in `index.ts`.
