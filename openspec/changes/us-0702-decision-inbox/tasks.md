# Tasks

## 1. Tests first (titles start with the requirement ID)

- [ ] 1.1 `apps/api/src/capabilities/decisions/proposals.db.test.ts` (real Postgres, app role): DEC-30 (evidence quote, `instruction` source), DEC-31, DEC-32, DEC-33 (stale path and `StaleProposalError` code check), DEC-35 (`stale` outcome), DEC-37, DEC-38 (`reject_reason` and `evidence_quote` guards).
- [ ] 1.2 `apps/api/src/capabilities/decisions/proposals.routes.test.ts` (through `createApp`): DEC-31 (evidence quote and reject reason in the view), DEC-34 (null reject reason), DEC-35, DEC-36, DEC-39.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_proposals.sql` (next free number): table with `-- owner: decisions`, `evidence_quote` NOT NULL non-blank, `reject_reason` nullable, the checks in design Data model (five source types, the `instruction` uuid and 500-character rule, the `reject_reason` code and `status = 'rejected'` rule), `decided_by` references users on delete set null, unique dedupe index, RLS, policies, grants (update on `status`, `decided_by`, `decided_at`, `reject_reason` only), the before-update transition trigger (`reject_reason` set only on `pending -> rejected`, fixed afterwards), audit trigger.
- [ ] 2.2 Add the `proposals` fixture (with an evidence quote) to `packages/db/src/isolation.db.test.ts`.

## 3. Shared types

- [ ] 3.1 `packages/shared/src/index.ts`: `ProposalStatus`, `ProposalView` (with the evidence quote and the reject reason or null).

## 4. API

- [ ] 4.1 `apps/api/src/capabilities/decisions/`: proposals store (`createProposal` requires and trims the evidence quote, refuses a blank one or an `instruction` one over 500 characters), handler registry, `StaleProposalError`, approve (row lock, savepoint, stale path to `rejected` with `reject_reason` and 409 `stale`) and reject (single and batch, batch outcome `stale`), routes, exports in `index.ts` (`createProposal`, `registerHandler`, `StaleProposalError`). Every route runs in the workspace transaction with the person actor; approve calls `admit` there. Document on `registerHandler` the handler contract (write only through the client; outward effects as outbox rows run after commit; one handler per class, dispatching on `payload.kind` when several items share a class; throw `StaleProposalError` for a stale proposal).
- [ ] 4.2 Wire the routes in `apps/api/src/app.ts` and `apps/api/src/main.ts`.
