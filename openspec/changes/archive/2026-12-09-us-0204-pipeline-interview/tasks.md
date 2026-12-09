## Tests (test writer)
- [x] `apps/api/src/capabilities/onboarding/interview.test.ts` (fake router, in-memory deps): ONB-40, 41, 42, 43 (router errors), 46
- [x] `apps/api/src/capabilities/onboarding/interview.db.test.ts`: ONB-43 (insert failure), 44, 45
- [x] `apps/web/src/Root.test.tsx`: ONB-47
- [x] `apps/web/src/PipelineInterviewPage.test.tsx`: ONB-48

## Records
- [x] `applyPipelineStages` in `records`, exported from its `index.ts`

## Onboarding API
- [x] Questions, task `propose-pipeline-stages`, `onboardingRoutes` (propose, apply); map every `ok: false` router result to 503
- [x] Mount in `createApp` (`deps.onboarding`); in `main.ts` build the router with `createPlatformRouter` and pass it

## Web
- [x] `createOnboardingApi` in `apps/web/src/onboardingApi.ts`
- [x] `PipelineInterviewPage` (form, editable list, failures), route `/setup/pipeline` in `Root`, admin "Pipeline setup" link in `WorkspaceHeader`
