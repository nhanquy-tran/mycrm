Depends on: #60, #63
Touches: briefs, records, capture, packages/shared/src/index.ts, apps/api/src/app.ts, apps/api/src/main.ts

Story: US-1102
Feature: F-11
Implements #188

# Brief API: what needs me today and at-risk deals with the reason

## Why

US-1102: a member sees which deals are slipping and why, before they slip. Rules decide what is at risk; the AI only words the reason, so the list is the same with the AI off.

## What changes

- New capability `briefs` with `GET /briefs/today` (`briefRoutes`), returning `BriefView`: tasks that need the member today and at-risk deals (`AtRiskDealView`) each with rule reasons, the last activity and one reason sentence.
- `buildBrief` combines the signals, `evaluateRisk` applies the rules (pure), `explainRisk` is the small-tier AI task that words one sentence per at-risk deal.
- `listBriefSignals(client)` in `records` (exported from its `index.ts`): candidate deals that could carry any reason (filtered and ordered by risk in SQL, at most 200, with a truncation flag), their contact email, last note, last completed task and overdue task count, and open tasks due by end of today.
- Last mail and last meeting of a deal's contact come from `capture` through `listReleasedMail` and `listMeetings` (existing exports).
- `BriefView`, `AtRiskDealView`, `BriefTaskView` in `packages/shared/src/index.ts`; the route is mounted in `app.ts` and given the AI router in `main.ts`.

## Out of scope

- Morning brief delivery, scheduling or email (US-1101), follow-up drafts (US-1103), any web page.
- Configurable thresholds (fixed constants), closed/won/lost states (none exist), per-owner filtering (no deal owner yet).
- Storing or caching reasons: no table, no migration, no ADR.
