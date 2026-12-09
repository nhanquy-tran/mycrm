Depends on: #58, #60
Touches: records, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/api.ts, apps/web/src/api.test.ts, apps/web/src/Root.test.tsx, apps/web/src/PipelinePage.tsx, apps/web/src/PipelinePage.test.tsx
Story: US-0602
Feature: F-06
Implements #61

# Pipeline kanban view: move a deal between stages

## Why

US-0602 wants a member to see the pipeline the way they like. #58 built deals and stages with their API; #60 built the deals pages and the records client. A member still cannot see all deals by stage or move one. This change adds a kanban board where each column is a stage and a card is a deal, and moving a card changes the deal's stage.

## What changes

- `PipelinePage` at `/pipeline`: one column per stage in pipeline order, plus a "No stage" column for deals with a null or unknown stage. A card shows deal name, amount and company, and links to the deal detail (#60).
- Moving a card: each card has a "Move to" select listing the stages (keyboard and touch friendly; no drag library). Choosing a stage moves the card at once and calls `PATCH /records/deals/:id` with only `stageId`; a failure puts the card back and shows an alert. Viewers see no select.
- `createRecordsApi` (#59/#60) gains `moveDeal(id, stageId)` returning `DealView`.
- A "Pipeline" header link for every signed-in role.

## Out of scope

- Table view, filters and saved views (the rest of US-0602 needs a follow-up issue); drag and drop; creating or reordering stages; ordering of cards within a column.
- Any API, database or shared-type change; stage moves proposed by AI (US-0605).

## Impact

- New: `PipelinePage.tsx` and its test. Changed: `Root.tsx`, `WorkspaceHeader.tsx`, `api.ts`, `api.test.ts`, `Root.test.tsx`.
- No new dependency, environment variable or ADR. The feature map row is not edited here; the completion review updates it.
