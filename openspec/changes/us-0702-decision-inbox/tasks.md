# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/decisions/proposals.db.test.ts` (real Postgres, app role): DEC-30, DEC-31, DEC-32, DEC-33, DEC-35, DEC-37, DEC-38.
- [ ] 1.2 `apps/api/src/capabilities/decisions/proposals.routes.test.ts` (through `createApp`): DEC-31, DEC-34, DEC-35, DEC-36, DEC-39.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_proposals.sql` (next free number): table with `-- owner: decisions`, checks, unique dedupe index, RLS, policies, grants, audit trigger.
- [ ] 2.2 Add the `proposals` fixture to `packages/db/src/isolation.db.test.ts`.

## 3. Shared types

- [ ] 3.1 `packages/shared/src/index.ts`: `ProposalStatus`, `ProposalView`.

## 4. API

- [ ] 4.1 `apps/api/src/capabilities/decisions/`: proposals store, handler registry, approve and reject (single and batch), routes, exports in `index.ts`.
- [ ] 4.2 Wire the routes in `apps/api/src/app.ts` and `apps/api/src/main.ts`.
