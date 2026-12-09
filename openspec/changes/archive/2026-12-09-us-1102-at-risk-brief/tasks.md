## Shared
- [x] `BriefView`, `AtRiskDealView`, `BriefTaskView` in `packages/shared/src/index.ts`

## Records
- [x] `listBriefSignals(client)` and its export from `records/index.ts`

## Briefs
- [x] `apps/api/src/capabilities/briefs/`: `evaluateRisk`, `explainRisk` task, `buildBrief`, `briefRoutes`, `index.ts`
- [x] Mount in `apps/api/src/app.ts`; pass the AI router in `apps/api/src/main.ts`

## Tests
- [x] `apps/api/src/capabilities/briefs/brief.db.test.ts`, `risk.test.ts`, `explain.test.ts`, `routes.test.ts`
