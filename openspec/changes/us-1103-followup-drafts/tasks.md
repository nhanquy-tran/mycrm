# Tasks

## 1. Tests first (titles start with the requirement ID)
- [ ] 1.1 `apps/api/src/capabilities/briefs/followup.test.ts` (fake router, fake injected deps): BRF-20 to BRF-26, BRF-28.
- [ ] 1.2 `apps/api/src/capabilities/briefs/followup.db.test.ts` (real Postgres, app role): BRF-27, BRF-29.

## 2. Shared and records
- [ ] 2.1 `packages/shared/src/index.ts`: `FollowUpDraftView` type.
- [ ] 2.2 `records`: `getDealFollowUpContext`; export from `index.ts`.

## 3. Briefs
- [ ] 3.1 `followup.ts`: `followUpTask`, `draftFollowUp`, `proposeFollowUp`.
- [ ] 3.2 `followup-routes.ts`: `followUpRoutes` for the two routes; export from `index.ts`.
- [ ] 3.3 `apps/api/src/main.ts`: mount the routes with the real `proposeSendMail` and a capture-backed `sentStyle`.
