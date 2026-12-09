Story: US-1303
Feature: F-13
Implements #15
Depends on: #12, #13, #2, #7, #10
Touches: ai-router, packages/ai, packages/db/migrations, apps/api/src/capabilities/ai-usage, apps/api/src/app.ts, apps/api/src/main.ts, packages/shared/src/index.ts, .env.example

# Cost meter per workspace and monthly cap

## Why

US-1303: an owner wants a monthly AI budget cap with a usage meter, so costs never surprise them. ADR-0007: the router meters cost per workspace, steps down a tier at 80% of the cap and stops non-essential tasks at 100%.

## What changes

- Migration `NNNN_ai_cost.sql`: tables `ai_budgets` (the cap per workspace) and `ai_spend_months` (spent micro-dollars per workspace per UTC month), both owned by `cost`, RLS forced.
- `packages/ai/src/cost/`: the router's budget gate (`createBudgetGate`) and a call recorder (`createSpendRecorder`) that adds each call's priced cost with one atomic upsert.
- Rules: below 80% a task runs at its declared tier; from 80% one tier lower (large to mid, mid to small, small stays small); from 100% non-essential tasks get `cap_reached` and essential tasks run at `small`.
- Calls with unknown cost (the workspace's own OpenAI-compatible or Ollama provider, #14) are not counted toward the cap.
- Default cap when a workspace has none: `AI_DEFAULT_MONTHLY_CAP_USD`, or 25 USD when unset or invalid.
- API (`apps/api/src/capabilities/ai-usage/`), admins: `GET /api/ai/usage` (the meter) and `PUT /api/ai/budget` (set the cap), wired into the running API in `apps/api/src/main.ts`.
- Both tables carry the ADR-0010 audit trigger (#10); every write names its actor.

## Out of scope

- The web meter and budget form (follow-up once the web shell has a settings page).
- Alerts or mail at 80% and 100%.
- A hard ceiling for essential tasks above 100% (open question for the owner in design.md).
- Reconciling with Anthropic's billing; per-user budgets; prices for non-Anthropic models.

## Impact

- New: `packages/db/migrations/NNNN_ai_cost.sql`, `packages/ai/src/cost/`, `apps/api/src/capabilities/ai-usage/`.
- Changed: `packages/ai/src/index.ts`, `apps/api/src/app.ts` (mount routes), `apps/api/src/main.ts` (one deps line), new `packages/ai/src/platform.ts` (router composition; API and worker wiring comes with the first feature that runs a task), `.env.example` (`AI_DEFAULT_MONTHLY_CAP_USD`).
