# Tasks

## 1. Tests first (titles start with the requirement ID)
- [x] 1.1 `apps/api/src/capabilities/briefs/followup.test.ts` (fake router, fake injected deps): BRF-20 to BRF-26, BRF-28.
- [x] 1.2 `apps/api/src/capabilities/briefs/followup.db.test.ts` (real Postgres, app role): BRF-27, BRF-29.

## 2. Shared and records
- [x] 2.1 `packages/shared/src/index.ts`: `FollowUpDraftView` type.
- [x] 2.2 `records`: `getDealFollowUpContext`; export from `index.ts`.

## 3. Briefs
- [x] 3.1 `followup.ts`: `followUpTask`, `draftFollowUp`, `proposeFollowUp`.
- [x] 3.2 `followup-routes.ts`: `followUpRoutes` for the two routes; export from `index.ts`.
- [x] 3.3 `apps/api/src/main.ts`: mount the routes with the real `proposeSendMail` and a capture-backed `sentStyle`.
