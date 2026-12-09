Depends on: #58, #12
Touches: onboarding, records, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/onboardingApi.ts, apps/web/src/PipelineInterviewPage.tsx, apps/web/src/PipelineInterviewPage.test.tsx, apps/web/src/Root.test.tsx
Story: US-0204
Feature: F-02
Implements #79

# Sales-process interview proposes and sets the pipeline stages

## Why

US-0204: an owner answers a few plain questions about how they sell and the pipeline matches their process without configuration. #58 delivers the `pipeline_stages` table; #12 delivers the AI router. This change adds the interview end to end: fixed questions, an AI proposal of stage names, a person-confirmed write of the stages, and the web page where an admin does it.

## What changes

- `GET /onboarding/pipeline-interview` returns the fixed questions (five, with ids `q1`..`q5`).
- `POST /onboarding/pipeline-interview/propose` takes the answers, runs router task `propose-pipeline-stages` (tier `small`, not essential, autonomy `settings`) and returns 3 to 8 proposed stage names. Nothing is written.
- `POST /onboarding/pipeline-interview/apply` (admin only) takes the stage names the person confirmed or edited and creates them as `pipeline_stages` in order, only while the workspace has none.
- `applyPipelineStages` is added to the `records` capability's `index.ts` (records owns `pipeline_stages`); the new `onboarding` folder calls it through that index.
- Web: `PipelineInterviewPage` at `/setup/pipeline` (answers form, "Suggest stages", editable stage list, "Save stages", every failure shown), a "Pipeline setup" header link for admins, and a small client `createOnboardingApi` in its own file.

## Out of scope

- A guided first-run flow that sends a new owner to this page automatically, and wiring it into the mailbox connect steps.
- Changing stages after setup (the records routes from #58 do that), and moving or deleting existing stages.
- Deal creation from the answers, and any use of mail or the mailbox in the interview.
- Storing the answers: they are not persisted.

## Impact

- New: `apps/api/src/capabilities/onboarding/` (routes, task); wired in `app.ts` and `main.ts` with the router. Web: `PipelineInterviewPage.tsx`, `onboardingApi.ts` and the page test.
- Changed: `apps/api/src/capabilities/records/index.ts`; `Root.tsx`, `WorkspaceHeader.tsx` and `Root.test.tsx` (one route branch, one link, one test).
- No migration, no new table, no new dependency or environment variable.
