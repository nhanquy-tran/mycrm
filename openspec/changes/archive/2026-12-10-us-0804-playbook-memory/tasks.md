## Database
- [x] Migration `playbook_versions` (next free number), RLS, grants, audit trigger; isolation-harness fixture.

## API (memory, onboarding)
- [x] `readPlaybook`, `savePlaybookSection`, `seedStagesEntry`, exported from `memory/index.ts`.
- [x] `playbookRoutes`; mount in `apps/api/src/app.ts`, pass deps in `apps/api/src/main.ts`.
- [x] Onboarding apply seeds `stages` through `memory/index.ts` in its transaction.

## Tests (named in the delta spec scenarios)
- [x] `apps/api/src/capabilities/memory/playbook.db.test.ts`, `apps/api/src/capabilities/memory/playbook.test.ts`, `apps/api/src/capabilities/onboarding/interview.db.test.ts`, `packages/db/src/isolation.db.test.ts`, `apps/web/src/PlaybookPage.test.tsx`.

## Web
- [x] `PlaybookPage` and an API client file; route in `Root.tsx`; "Playbook" link in `WorkspaceHeader.tsx`.
