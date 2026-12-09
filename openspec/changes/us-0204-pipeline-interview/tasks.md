## Tests (test writer)
- [ ] `apps/api/src/capabilities/onboarding/interview.test.ts` (fake router, in-memory deps): ONB-40, 41, 42, 43 (router errors), 46
- [ ] `apps/api/src/capabilities/onboarding/interview.db.test.ts`: ONB-43 (insert failure), 44, 45
- [ ] `apps/web/src/Root.test.tsx`: ONB-47
- [ ] `apps/web/src/PipelineInterviewPage.test.tsx`: ONB-48

## Records
- [ ] `applyPipelineStages` in `records`, exported from its `index.ts`

## Onboarding API
- [ ] Questions, task `propose-pipeline-stages`, `onboardingRoutes` (propose, apply); map every `ok: false` router result to 503
- [ ] Mount in `createApp` (`deps.onboarding`); in `main.ts` build the router with `createPlatformRouter` and pass it

## Web
- [ ] `createOnboardingApi` in `apps/web/src/onboardingApi.ts`
- [ ] `PipelineInterviewPage` (form, editable list, failures), route `/setup/pipeline` in `Root`, admin "Pipeline setup" link in `WorkspaceHeader`
