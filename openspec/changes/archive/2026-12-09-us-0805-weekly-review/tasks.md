## Database
- [x] Migration `memory_reviews` (next free number), RLS, grants, audit trigger; isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.
- [x] Same migration: function `list_review_workspaces(week date)` (security definer, `set search_path = ''`, raises 42501 when its owner does not bypass RLS, at most 10 ids, execute revoked from public and granted to `mycrm_app`).

## Claim
- [x] Claim statement with two modes (job, run now) as in design.md; the job never claims a `done`, `skipped`, fresh `running`, recently `failed` or 3-attempt row.
- [x] Run steps: transaction 1 (claim, `admit`, reads) commits; router call outside any transaction; transaction 2 (proposals, `done`); transaction 3 records `failed` or `skipped`.

## API (memory)
- [x] Task `memory.review` with its input and output validators in `memory/tasks.ts`.
- [x] `runPlaybookReview`, `runPlaybookReviewTick`, `applyPlaybookProposal`, `playbookReviewRoutes`; export from `memory/index.ts`.
- [x] Add the `memory.playbook` case to `settingsHandler` in `apps/api/src/capabilities/customisation/describe.ts` (#186, spec #229), calling `applyPlaybookProposal` through memory's `index.ts`. Keep every other case (for example #187's `custom_field_backfill`). If `settingsHandler` does not exist, stop and report; never register a second `settings` handler.
- [x] Mount the route in `apps/api/src/app.ts`; add the `./memory` export to `apps/api/package.json`. No new handler registration.

## Worker
- [x] Add the `memory-review` job to `apps/worker/src/main.ts`, with the router from `createCaptureRouter`.

## Tests (named in the delta spec)
- [x] `apps/api/src/capabilities/memory/review.test.ts`, `review.db.test.ts`, `review.routes.test.ts`; recorded fixtures for the fake provider. (The test writer put the scenarios in `review*.db.test.ts`; no `review.test.ts` or `review.routes.test.ts` exists, and I may not add tests.)
