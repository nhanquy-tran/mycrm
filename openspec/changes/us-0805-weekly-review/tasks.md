## Database
- [ ] Migration `memory_reviews` (next free number), RLS, grants, audit trigger; isolation-harness fixture in `packages/db/src/isolation.db.test.ts`.

## API (memory)
- [ ] Task `memory.review` with its input and output validators in `memory/review.ts`.
- [ ] `runPlaybookReview`, `runPlaybookReviewTick`, `registerPlaybookHandler`, `playbookReviewRoutes`; export from `memory/index.ts`.
- [ ] Mount the route in `apps/api/src/app.ts`; register the handler in `apps/api/src/main.ts`; add the `./memory` export to `apps/api/package.json`.

## Worker
- [ ] Add the `memory-review` job to `apps/worker/src/main.ts`, with the router from `createCaptureRouter`.

## Tests (named in the delta spec)
- [ ] `apps/api/src/capabilities/memory/review.test.ts`, `review.db.test.ts`, `review.routes.test.ts`; recorded fixtures for the fake provider.
