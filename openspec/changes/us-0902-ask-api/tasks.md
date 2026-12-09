## Shared
- [ ] `AskAnswerView` in `packages/shared/src/index.ts`

## Owners
- [ ] `searchRecords` in `records`, `searchReleasedMail` in `capture`, `searchFacts` in `memory`, each exported from its `index.ts`

## Ask
- [ ] `apps/api/src/capabilities/ask/`: `askQuestion` task, `retrieve`, `answerQuestion`, `askRoutes`, `index.ts`
- [ ] Mount in `apps/api/src/app.ts`; pass the AI router in `apps/api/src/main.ts`

## Tests
- [ ] `apps/api/src/capabilities/ask/retrieve.db.test.ts`, `answer.test.ts`, `routes.test.ts`
