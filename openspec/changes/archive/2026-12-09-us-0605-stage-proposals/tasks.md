# Tasks

## 1. Tests first (titles start with the requirement ID)
- [x] 1.1 `apps/api/src/capabilities/records/stage-propose.db.test.ts` (real Postgres, fake provider): REC-90, REC-92, REC-93, REC-94, REC-95, REC-96, REC-98, REC-99.
- [x] 1.2 `apps/api/src/capabilities/records/stage-propose.test.ts` (stubs): REC-91, REC-97.

## 2. Database
- [x] 2.1 `packages/db/migrations/NNNN_stage_checks.sql` (next free number): table with `-- owner: records`, unique `(workspace_id, source_id, deal_id)`, foreign keys to `capture_items` and `deals` on delete cascade, outcome and error code checks, ENABLE and FORCE RLS, select, insert and update policies, grants, audit trigger.
- [x] 2.2 `stage_checks` fixture in `packages/db/src/isolation.db.test.ts`.

## 3. Records
- [x] 3.1 `records/stage-propose.ts`: task `stage.propose`, the 0.7 confidence constant, `proposeStageMoves` (pairs by sender address and contact email, claim, verified quote as evidence quote), `moveStageFromProposal` (dispatch on `payload.kind`; `StaleProposalError` codes `stage-changed`, `deal-deleted`, `stage-deleted` from `decisions/index.ts`; person edit of `stageId` by `decided_by`), `runStageProposeTick`; export them from `records/index.ts`.

## 4. Wiring
- [x] 4.1 `apps/api/src/main.ts`: register the `stage_move` handler.
- [x] 4.2 `apps/worker/src/main.ts`: import `runStageProposeTick` from `@mycrm/api/records` and run it on the existing interval after the deal sweep.
