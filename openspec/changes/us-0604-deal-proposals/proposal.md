Depends on: #169, #168, #126
Touches: records, capture, apps/api/package.json, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/capture/index.ts, apps/api/src/capabilities/capture/reader.ts, apps/api/src/main.ts, apps/worker/src/main.ts

Story: US-0604
Feature: F-06
Implements #179

# Deals proposed from email threads

## Why

US-0604: a member wants new opportunities in their mail noticed so none are missed, without the AI creating deals behind their back. Released business mail is read by a small-tier task through the AI router (ADR-0007), with the mail text treated as data; a likely deal becomes a proposal in the decision inbox (#169) with the sentence that triggered it as its evidence quote, and approving it creates the deal.

## What changes

- Table `deal_threads` (owner `records`): one row per released mail already examined, so each is read by the model once and gets at most one proposal.
- Task `deal.propose` (small tier, declared in the records capability): input sender, subject, snippet; output whether it is a deal, a name, an optional amount and a quote.
- `proposeDeals` sweeps recent released business mail, asks `admit` (#168) for `record_create`, runs the task, and stores a `record_create` proposal through `createProposal` with the verified quote as its evidence quote (required by #169).
- `createDealFromProposal`, registered with `registerHandler` for `record_create`, creates the deal linked to the contact and its company on approval; if the contact was deleted since, it throws the stale-proposal error from #169, so the proposal is rejected with a reason.
- `runDealProposeTick` in the worker, imported through a new `@mycrm/api/records` package export; `listRecentBusinessItems` in `capture` gives the sweep its candidates.

## Out of scope

- A deal's stage and amount are not set by the handler (the person fills them in; the model's amount appears in the summary only).
- Stage-move proposals (US-0605), merging into an existing open deal, proposing from meetings or notes.
- Mail older than 7 days when the sweep first sees it (no backfill).
- Redacting a pending proposal's evidence quote when its workspace's mail is removed (see `NOTES.md`).
- UI: the inbox page is US-0703.
