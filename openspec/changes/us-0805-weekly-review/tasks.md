## Database
- [ ] Migration `memory_reviews` (next free number), RLS, grants, audit trigger; isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.
- [ ] Same migration: function `list_review_workspaces(week date)` (security definer, `set search_path = ''`, at most 10 ids, execute revoked from public and granted to `mycrm_app`).

## Claim
- [ ] Claim statement with two modes (job, run now) as in design.md; the job never claims a `done`, `skipped`, fresh `running`, recently `failed` or 3-attempt row.
- [ ] Run steps: transaction 1 (claim, `admit`, reads) commits; router call outside any transaction; transaction 2 (proposals, `done`); transaction 3 records `failed` or `skipped`.

## API (memory)
- [ ] Task `memory.review` with its input and output validators in `memory/review.ts`.
- [ ] `runPlaybookReview`, `runPlaybookReviewTick`, `applyPlaybookProposal`, `playbookReviewRoutes`; export from `memory/index.ts`.
- [ ] Add the `memory.playbook` case to the `settings` dispatcher in `customisation/handler.ts` (#186), calling `applyPlaybookProposal` through memory's `index.ts`.
- [ ] Mount the route in `apps/api/src/app.ts`; add the `./memory` export to `apps/api/package.json`. No new handler registration.

## Worker
- [ ] Add the `memory-review` job to `apps/worker/src/main.ts`, with the router from `createCaptureRouter`.

## Tests (named in the delta spec)
- [ ] `apps/api/src/capabilities/memory/review.test.ts`, `review.db.test.ts`, `review.routes.test.ts`; recorded fixtures for the fake provider.
