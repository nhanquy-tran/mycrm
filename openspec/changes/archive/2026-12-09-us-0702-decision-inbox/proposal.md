Depends on: #166
Touches: decisions, packages/shared/src/index.ts, apps/api/src/capabilities/decisions/index.ts, apps/api/src/app.ts, apps/api/src/main.ts

Story: US-0702
Feature: F-07
Implements #169
Amended 2026-12-09 before the build for #170 (evidence quote), #180 (stale proposals) and #186 (typed instructions as evidence).

# Proposals and the decision inbox API with batch approve and reject

## Why

US-0702: a member wants one inbox for every proposal so reviewing takes minutes a day. When `admit` (#166) answers `propose`, the action must wait as a stored proposal that a person approves or rejects. This item delivers the store, the inbox API and the batch calls.

## What changes

- Table `proposals` in the `decisions` capability, with the evidence quote stored on each proposal and a nullable reject reason code.
- `createProposal` (called by later items through `decisions/index.ts`, on the caller's transaction) and `registerHandler` (one handler per action class, registered in code at start-up).
- `GET /proposals` (keyset, filter by status), `POST /proposals/:id/approve`, `POST /proposals/:id/reject`, `POST /proposals/approve` and `POST /proposals/reject` with at most 50 ids.
- Approve runs the class handler in the same transaction as the status change. A handler that finds the proposal stale throws `StaleProposalError`; the proposal is then rejected with that code.
- A fifth evidence source type, `instruction`, for a request a person typed.

## Out of scope

- UI, undo and the `undone` transition (US-0703; the status value exists in the check constraint only).
- Any real handler and any caller of `createProposal`; each later item registers and calls its own.
- A route to create a proposal, expiry of old proposals, notifications.
- Token scopes (#191).
