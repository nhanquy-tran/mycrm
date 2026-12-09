Depends on: #169, #179, #61
Touches: records, apps/api/src/capabilities/records/index.ts, apps/api/src/main.ts, apps/worker/src/main.ts

Story: US-0605
Feature: F-06
Implements #180

# Stage moves proposed with the sentence that triggered them

## Why

US-0605: a member wants the pipeline to stay current and to know why a deal moved. Released mail from a deal's contact is read by a small-tier task through the AI router (ADR-0007), with the mail text treated as data. When the mail says the deal has moved on, a `stage_move` proposal waits in the decision inbox (#169) with the triggering sentence as its evidence quote; approving it moves the deal, and a proposal whose deal has changed since is rejected with a reason.

## What changes

- Table `stage_checks` (owner `records`): one row per (released mail, deal) pair already examined, claimed before the model call, so a mail is read once per deal.
- Task `stage.propose` (small tier, declared in records): input the deal, its current stage, the workspace's stages and the mail; output whether to move, a stage id, a confidence and the triggering sentence.
- `proposeStageMoves` sweeps recent released business mail (the candidate list from #179), pairs each mail with the deals whose contact email matches the sender, asks admission for `stage_move`, runs the task, and stores a `stage_move` proposal through the decisions API with the verified sentence as its evidence quote.
- `moveStageFromProposal`, registered as the `stage_move` handler, moves the deal on approval and records the move as the approver's edit; a deal whose stage changed since, or a deleted deal or stage, throws the stale-proposal error from #169 (`stage-changed`, `deal-deleted`, `stage-deleted`).
- `runStageProposeTick` in the worker, imported through the `@mycrm/api/records` export that #179 adds.

## Out of scope

- Moving a deal without approval at `do_and_tell` or `do_silently` (always a proposal here).
- Mail not from the deal's contact (other people at the company, CC), meetings, notes and transcripts.
- Retrying a failed check, and mail older than 7 days when the sweep first sees it.
- A per-workspace or adjustable confidence threshold.
- UI: the inbox page is #170.
