# Tasks

## 1. Tests first (each test title starts with its requirement ID; fake provider only, never the network)

- [ ] 1.1 `packages/ai/src/egress/egress.db.test.ts` (real Postgres, as the app role `mycrm_app`): AIR-40 (row committed before the provider call), AIR-41 (outcome, tokens, cost; provider error), AIR-42 (no content in any column), AIR-44 (no delete, no identity-column update), AIR-46 (isolation, unset workspace sees nothing, insert with another id fails `42501`).
- [ ] 1.2 `packages/ai/src/egress/recorder.test.ts`: AIR-43 (insert failure: no provider request; update failure: output discarded) with a stub `inWorkspace`.
- [ ] 1.3 `apps/api/src/capabilities/ai-egress/routes.test.ts`: AIR-45 (two pages of 100 and 20, cursor, member 403).

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_ai_egress_log.sql` (`NNNN` = the next free number on main at build time): table with `-- owner: egress` on the line before `create table`, checks, index, enable and force RLS, select/insert/update policies, column-level update grant, no delete.

## 3. Egress capability (`packages/ai/src/egress/`)

- [ ] 3.1 `recorder.ts`: `createEgressRecorder` (insert on start, update on finish).
- [ ] 3.2 `list.ts`: `listEgress` with keyset pagination on an id cursor (design, Pagination); `index.ts`; export from `packages/ai/src/index.ts`.
- [ ] 3.3 Add `createEgressRecorder({ inWorkspace })` as one line to `recorders` in `packages/ai/src/platform.ts` (#15).

## 4. API (`apps/api/src/capabilities/ai-egress/`)

- [ ] 4.1 `GET /api/ai/egress` behind the #7 admin check; type `AiEgressRowView` in `packages/shared/src/`; mount in `apps/api/src/app.ts`.

## 5. Finish

- [ ] 5.1 Run `npm run check` and fix all failures.
