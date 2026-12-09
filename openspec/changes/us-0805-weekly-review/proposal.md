Depends on: #177, #169, #174, #186
Touches: memory, customisation, apps/api/src/capabilities/memory/index.ts, apps/api/src/capabilities/customisation/describe.ts, apps/api/src/app.ts, apps/api/package.json, apps/worker/src/main.ts, packages/db/src/isolation.db.test.ts

Story: US-0805
Feature: F-08
Requirement IDs: MEM-50..59
Implements #178

Assumed from #177: memory exports `savePlaybookSection(client, { section, body, expectedVersion, actorId })`, which runs on the passed client inside the caller's transaction (it takes the section's advisory lock there and never begins or commits), records source `person` with that actor, and returns the new version or a `version_conflict` result when the current version differs from the expected one. If #177 lands with another shape, the builder adapts the handler call, not this behaviour.

# Weekly "what I learned" review proposes playbook changes for approval

## Why

US-0805: an owner wants memory to improve itself under their control. ADR-0006 lets the AI propose playbook changes but applies them only after a person approves. #177 stores the playbook, #174 extracts the week's facts, #169 holds proposals and #186 owns the `settings` approval dispatcher. This item reads the week's facts and the current playbook, asks the router (mid tier) for playbook changes, and stores each as a `settings` proposal.

## What changes

- Migration `packages/db/migrations/NNNN_memory_reviews.sql` (`NNNN` = next free number on main): table `memory_reviews` (owner: memory), one row per workspace and week, and the security-definer function `list_review_workspaces(week date)` that gives the weekly job at most 10 workspace ids due for review (the job runs with no tenant set, and `workspaces` has forced RLS).
- Router task `memory.review` (mid tier, non-essential, autonomy `settings`) declared in memory.
- `runPlaybookReview` (exported by memory): gathers facts and playbook, runs the task, validates the output, and stores one proposal per change with `createProposal`.
- `runPlaybookReviewTick` (exported by memory): the weekly job, called from the worker.
- `playbookReviewRoutes`: `POST /playbook/review` (admin, "run now").
- `applyPlaybookProposal` (exported by memory): the `memory.playbook` branch of the `settings` approval handler; on approval it writes a new playbook version through #177's `savePlaybookSection`. #169 allows one handler per class and #186 (spec merged in #229) owns the `settings` handler, settingsHandler in `customisation/describe.ts`, registered in `main.ts`. This change adds a `memory.playbook` case to that handler instead of registering a second one.
- The proposal summary carries the proposed body, so the approver reads what they approve in the inbox.

## Out of scope

- A page or button (the API route is the whole "run now"); proposals show in the decision inbox (#170) as they are.
- Changes to anything but the three playbook sections; facts are never changed by the review.
- Reviewing facts older than 7 days, backfills, a per-workspace schedule or hour.
- Editing `docs/` (see `NOTES.md`).

## Impact

- New: migration, `memory/review*.ts` and tests, recorded fixtures for the fake provider, one isolation-harness fixture.
- Edited: the files named in `Touches` (`apps/api/package.json` gains the `./memory` export for the worker).
- No new dependency; ADR-0004, 0005, 0006, 0007, 0010 followed; no new ADR.
