# Notes: us-1303-cost-cap

## Summary

- Migration `0008_ai_cost.sql`: `ai_budgets` and `ai_spend_months` (owner `cost`), forced RLS, policies, grants (no delete on spend), ADR-0010 audit triggers.
- `packages/ai/src/cost/`: `createBudgetGate` + `parseDefaultCap` (tier table), `createSpendRecorder` (one atomic upsert, actor `system` or the person), `readUsage`, `setMonthlyCap`. `packages/ai/src/platform.ts`: `createPlatformRouter`.
- API: `GET /ai/usage`, `PUT /ai/budget` (admin) in `apps/api/src/capabilities/ai-usage/`, mounted in `app.ts` and wired in `main.ts`. Types in `packages/shared/src/ai-usage.ts`.
- `apps/api/tsconfig.json` now sets `allowImportingTsExtensions` (as `packages/ai` does) because the API is the first app to import `@mycrm/ai`, whose sources use `.ts` imports.
- Verification: `npm run check` and `npm run build` pass against a real Postgres (169 tests, AIR-30..39). The run printed one unhandled "terminating connection" error from the existing `single-mode.db.test.ts` teardown (test database dropped while a pool client closed); it is not from this change.

## Needs a person

- `.env.example` is denied to the developer role: add the line `AI_DEFAULT_MONTHLY_CAP_USD=` (task 5.1).
- `apps/api/package.json` does not list `@mycrm/ai` as a dependency (workspace resolves it anyway, as for the tests); add `"@mycrm/ai": "*"` if the lockfile policy needs it.

## Deviations

- With no `ANTHROPIC_API_KEY`, `createPlatformRouter`'s resolver rejects with `Error("no_provider")`; the router (#12) maps any resolver failure to `provider_error`, so the coded `no_provider` is only visible in the thrown error, not in the result.
- `createPlatformRouter` is also exported from `packages/ai/src/index.ts`.

## Docs to update

- `docs/`: note the cost capability and `AI_DEFAULT_MONTHLY_CAP_USD` in `docs/architecture.md`.

## Test concerns

None.

## Debugging

- **Failure:** `npm run check` module check reported 13 findings. `cost/gate.ts`, `cost/spend.ts`, `cost/gate.test.ts` and `cost/cost.db.test.ts` imported `../router/<file>.ts` directly, but `cost` and `router` are separate capabilities (rule 9).
- **Evidence:** `.factory/tmp/check.log`; the tests were green in `green.log`. `providers` already imports `../router/index.ts`.
- **Verdict:** code (gate.ts, spend.ts) and test imports (no assertion changed).
- **Change:** `gate.ts` and `spend.ts` import types from `../router/index.ts`. Both tests import `createAiRouter`, `createFakeProvider`, `defineTask`, `testing`, `v` and the types from the router index, and `allowAll` became `testing.allowAll`. `router/test-tasks.ts` is not exported from the index because it registers tasks at import and would clash with `providers/test-tasks.ts`. So `cost/test-tasks.ts` holds a copy of `summarizeDeal` and `fixtureFor` built on the index exports.
