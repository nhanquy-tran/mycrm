Depends on: #61, #181
Touches: ask, records, packages/shared/src/index.ts, apps/api/src/capabilities/records/index.ts

Story: US-0903
Feature: F-09
Requirement IDs: ASK-20..29

# Explain a pipeline total

## Why

US-0903: an owner looking at a pipeline column or the pipeline total wants to know what the number is made of. The change lists the deals behind the number (computed in SQL) and adds an AI explanation that cites those deals.

## What changes

- `POST /ask/explain-total` (added to the ask routes of #181), body `{stageId?: uuid}`; no `stageId` means the whole pipeline. Returns `ExplainTotalView`: `{status: "explained" | "refused" | "empty", total, count, truncated, deals[], explanation, citations[]}`.
- `listTotalDeals` (new export of `records`): the deals of one stage or of the workspace, the SQL sum of their `amount` and their count, and the top 50 deals by amount.
- `explainTotal` (ask): admits the read, loads the deals, asks the router (`explain-total` task, mid tier) for a short explanation that cites deals, and accepts it only if every citation is one of the listed deals.
- `ExplainTotalView` in `packages/shared/src/index.ts`.

## Out of scope

- The kanban button and any web page: a follow-up issue on the web app (needs #61's page); see NOTES.md.
- Won/lost or probability weighting (deals have no status), currency (deals have no currency column), forecasts, history of a total, storing explanations.
- Retrieval of mail and notes; the explanation is from the deal rows only.
