## Shared
- [ ] `BriefView`, `AtRiskDealView`, `BriefTaskView` in `packages/shared/src/index.ts`

## Records
- [ ] `listBriefSignals(client)` and its export from `records/index.ts`

## Briefs
- [ ] `apps/api/src/capabilities/briefs/`: `evaluateRisk`, `explainRisk` task, `buildBrief`, `briefRoutes`, `index.ts`
- [ ] Mount in `apps/api/src/app.ts`; pass the AI router in `apps/api/src/main.ts`

## Tests
- [ ] `apps/api/src/capabilities/briefs/brief.db.test.ts`, `risk.test.ts`, `explain.test.ts`, `routes.test.ts`
