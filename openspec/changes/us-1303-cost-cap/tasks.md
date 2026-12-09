# Tasks

## 1. Tests first (each test title starts with its requirement ID; fake provider only, never the network)

- [ ] 1.1 `packages/ai/src/cost/gate.test.ts`: AIR-30, AIR-31, AIR-32 (tier table, including the router run with the fake provider), AIR-34 (month rollover with a fixed clock), AIR-35 (gate store error), against a stub store.
- [ ] 1.2 `packages/ai/src/cost/cost.db.test.ts` (real Postgres, as the app role `mycrm_app`): AIR-33 (two concurrent upserts, `null` cost ignored), AIR-35 (spend upsert error gives `record_failed`), AIR-39 (audit events with actor `system` for a job and the person for a user run), AIR-38 (isolation, unset workspace sees nothing, insert with another id fails `42501`).
- [ ] 1.3 `apps/api/src/capabilities/ai-usage/routes.test.ts`: AIR-36 (default cap, admin update, 0 refused, member 403), AIR-37 (meter body at 85%; the routes answer through `createApp` with the `aiUsage` and `workspaces` deps).

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_ai_cost.sql` (`NNNN` = the next free number on main at build time): both tables, each with `-- owner: cost` on the line before `create table`, checks, enable and force RLS, policies, grants to the app role (no delete on spend), and the #10 audit trigger on both (design, Audit).

## 3. Cost capability (`packages/ai/src/cost/`)

- [ ] 3.1 `gate.ts`: `createBudgetGate` with the tier table and the default cap.
- [ ] 3.2 `spend.ts`: `createSpendRecorder` with the single upsert, passing the actor (design, Audit).
- [ ] 3.3 `usage.ts`: `readUsage` and `setMonthlyCap`; `index.ts`; export from `packages/ai/src/index.ts`.
- [ ] 3.4 `packages/ai/src/platform.ts`: `createPlatformRouter({ inWorkspace, env, fetch })` with the platform Anthropic provider, the gate and `recorders: [spendRecorder]`, one per line (design, Platform composition); no API or worker wiring.

## 4. API (`apps/api/src/capabilities/ai-usage/`)

- [ ] 4.1 `GET /api/ai/usage`, `PUT /api/ai/budget` behind the #7 admin check; types `AiUsageView` and `AiBudgetInput` in `packages/shared/src/`; mount in `apps/api/src/app.ts`; `PUT` passes the session user as actor.
- [ ] 4.2 `apps/api/src/main.ts`: one line passing `aiUsage` deps to `createApp`, with `inWorkspace` built as `(id, fn, actor) => withWorkspace(pool, id, fn, actor)` (design, Hot files).

## 5. Finish

- [ ] 5.1 `.env.example`: add `AI_DEFAULT_MONTHLY_CAP_USD=` (name only).
- [ ] 5.2 Run `npm run check` and fix all failures.
