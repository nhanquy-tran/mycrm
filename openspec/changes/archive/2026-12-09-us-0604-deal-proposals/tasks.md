# Tasks

## 1. Tests first (titles start with the requirement ID)
- [x] 1.1 `apps/api/src/capabilities/records/deal-propose.db.test.ts` (real Postgres, fake provider): REC-80, REC-82, REC-83, REC-84, REC-86, REC-87, REC-88.
- [x] 1.2 `apps/api/src/capabilities/records/deal-propose.test.ts` (stubs): REC-81, REC-83, REC-85.

## 2. Database
- [x] 2.1 `packages/db/migrations/NNNN_deal_threads.sql` (next free number): table, `-- owner: records`, unique key, foreign key to `capture_items`, RLS, policies, grants, audit trigger.
- [x] 2.2 `deal_threads` fixture in `packages/db/src/isolation.db.test.ts`.

## 3. Capture
- [x] 3.1 `listRecentBusinessItems` in `capture/reader.ts`, exported from `capture/index.ts`.

## 4. Records
- [x] 4.1 `records/deal-propose.ts`: task `deal.propose`, `proposeDeals` (passes the verified quote as the evidence quote), `createDealFromProposal` (throws `StaleProposalError('contact-deleted')` from `decisions/index.ts` for a deleted contact), `runDealProposeTick`; export from `records/index.ts`.

## 5. Wiring
- [x] 5.1 `apps/api/src/main.ts`: register the `record_create` handler.
- [x] 5.2 `apps/api/package.json`: add `"./records": "./src/capabilities/records/index.ts"` to `exports`; `apps/worker/src/main.ts`: import `runDealProposeTick` from `@mycrm/api/records` and run it on the existing interval with the capture router.
