## Shared
- [x] `AskAnswerView` in `packages/shared/src/index.ts`

## Owners
- [x] `searchRecords` in `records`, `searchReleasedMail` in `capture`, `searchFacts` in `memory`, each exported from its `index.ts`; `searchFacts` returns active facts only, `searchReleasedMail` skips excluded senders

## Ask
- [x] `apps/api/src/capabilities/ask/`: `askQuestion` task, `retrieve`, `answerQuestion` (calls `admit` for `read` before searching), `askRoutes`, `index.ts`
- [x] Mount in `apps/api/src/app.ts`; pass the AI router in `apps/api/src/main.ts`

## Tests
- [x] `apps/api/src/capabilities/ask/retrieve.db.test.ts`, `answer.test.ts`, `routes.test.ts`
