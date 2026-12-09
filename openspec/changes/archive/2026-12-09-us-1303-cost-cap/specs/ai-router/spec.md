## Purpose

The AI router is the one path for every model call: tasks declared once with a tier, output schema and egress description, run through `ai.run` with cost, cap and egress enforced in one place (ADR-0007).

## ADDED Requirements

### Requirement: AIR-30 Below 80% of the cap tasks run at their declared tier
The budget gate SHALL allow every task at its declared tier while this UTC month's spend is below 80% of the workspace's cap.

#### Scenario: AIR-30 a large task runs large at 79%
- **GIVEN** workspace A with a cap of 10 USD and 7.90 USD spent this month
- **WHEN** a non-essential `large` task runs
- **THEN** the gate allows it at tier `large`

### Requirement: AIR-31 From 80% tasks step down one tier
From 80% up to below 100% of the cap, the gate SHALL allow each task one tier lower than declared: `large` to `mid`, `mid` to `small`, `small` stays `small`.

#### Scenario: AIR-31 tiers step down at 80%
- **GIVEN** workspace A with a cap of 10 USD and 8.00 USD spent this month
- **WHEN** `large`, `mid` and `small` tasks run
- **THEN** the gate allows them at `mid`, `small` and `small`

### Requirement: AIR-32 At 100% non-essential tasks stop
From 100% of the cap, the gate SHALL deny non-essential tasks, so `ai.run` returns `cap_reached` without a provider call, and SHALL allow essential tasks at tier `small`.

#### Scenario: AIR-32 non-essential stops and essential runs small
- **GIVEN** workspace A with a cap of 10 USD and 10.00 USD spent this month
- **WHEN** a non-essential `mid` task and an essential `large` task run through the router with the fake provider
- **THEN** the first returns `cap_reached` with no provider request, and the second runs on the fake provider's small model

### Requirement: AIR-33 Each priced call adds to this month's spend atomically
After each call with a known cost the spend recorder SHALL add the cost to the workspace's row for the current UTC month in one statement. A call with unknown cost (`null`) MUST NOT change the spend.

#### Scenario: AIR-33 concurrent calls are both counted and unknown cost is ignored
- **GIVEN** workspace A with no spend this month
- **WHEN** two calls costing 1500 and 2500 micro-dollars finish concurrently, and a third call with cost `null` finishes
- **THEN** this month's row has `spent_micro_usd` 4000 and `calls` 2

### Requirement: AIR-34 Spend resets with the UTC month
The gate and the meter SHALL read only the current UTC month's spend.

#### Scenario: AIR-34 last month's spend does not count
- **GIVEN** workspace A with a cap of 10 USD, 12 USD spent in 2026-11 and nothing in 2026-12, and the clock at 2026-12-01T00:00:01Z
- **WHEN** a non-essential `large` task runs
- **THEN** the gate allows it at tier `large`

### Requirement: AIR-35 Store failures stop spending
When the gate cannot read the cap or the spend, `ai.run` SHALL return `budget_unavailable` without a provider call. When the spend cannot be written, the call's output MUST be discarded with `record_failed`.

#### Scenario: AIR-35 gate and recorder store errors fail closed
- **GIVEN** an `inWorkspace` port that throws on the gate's query, and separately one that throws on the spend upsert
- **WHEN** `ai.run` is called in each case with the fake provider
- **THEN** the first returns `budget_unavailable` with no provider request, and the second returns `record_failed` with no output

### Requirement: AIR-36 Admins set the cap; a default applies otherwise
A workspace without a budget row SHALL use `AI_DEFAULT_MONTHLY_CAP_USD`, or 25 USD when that is unset or invalid. `PUT /api/ai/budget` SHALL accept a cap from 1 to 10000 USD from admins only.

#### Scenario: AIR-36 default cap, admin update and member refusal
- **GIVEN** `AI_DEFAULT_MONTHLY_CAP_USD` set to `abc` and workspace A without a budget row
- **WHEN** an admin reads `GET /api/ai/usage`, puts `{ monthlyCapUsd: 50 }`, puts `{ monthlyCapUsd: 0 }`, and a member puts `{ monthlyCapUsd: 80 }`
- **THEN** the first read shows `capUsd` 25, the first put returns 200 with `capUsd` 50, the zero cap returns 400, the member gets 403, and the stored cap is 50000000 micro-dollars

### Requirement: AIR-37 The usage meter shows spend, cap and state
`GET /api/ai/usage` SHALL return the current UTC month, spent and cap in dollars, the percent used and the state `normal`, `step_down` or `stopped`, and SHALL be served by the running API.

#### Scenario: AIR-37 the meter reports step_down at 85%
- **GIVEN** workspace A with a cap of 20 USD and 17 USD spent in 2026-12
- **WHEN** an admin calls `GET /api/ai/usage`
- **THEN** the body is `{ month: "2026-12", spentUsd: 17, capUsd: 20, percent: 85, state: "step_down" }`

#### Scenario: AIR-37 the usage route answers through createApp with the aiUsage deps
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `aiUsage` deps that `main.ts` passes, and an admin session of workspace A without a budget row
- **WHEN** the admin sends `GET /ai/usage`
- **THEN** the response is 200 with the default `capUsd`, and an app built without the `aiUsage` deps answers 404

### Requirement: AIR-38 Budgets and spend are isolated per workspace
Rows in `ai_budgets` and `ai_spend_months` SHALL be visible and writable only within their workspace under row-level security, as the app role `mycrm_app`.

#### Scenario: AIR-38 another workspace and no workspace see nothing
- **GIVEN** budget and spend rows for workspaces A and B, connected as the app role `mycrm_app`
- **WHEN** acting as A it selects both tables, updates B's spend row and inserts a spend row with B's id, and then with no workspace set it selects both tables
- **THEN** A sees only its rows, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selections return 0 rows

### Requirement: AIR-39 Spend and budget writes are audited with their actor
Every write to `ai_budgets` and `ai_spend_months` SHALL be recorded by the ADR-0010 audit trigger with actor `system` for a run without `actorUserId` and the person for a run or request by a signed-in user.

#### Scenario: AIR-39 a job's spend is audited as system and a user's run as the person
- **GIVEN** workspace A with the audit trigger of #10, a priced fake provider, and user U
- **WHEN** one task runs without `actorUserId` and one runs with `actorUserId` U
- **THEN** `audit_events` has two `ai_spend_months` events, the first with actor kind `system` and no actor id and the second with actor kind `person` and actor U
