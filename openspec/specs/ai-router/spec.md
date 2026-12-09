# ai-router Specification

## Purpose
The AI router is the one path for every model call: tasks declared once with a tier, output schema and egress description, run through `ai.run` with cost, cap and egress enforced in one place (ADR-0007).

## Requirements

### Requirement: AIR-01 Tasks are declared once in a registry
Every model task SHALL be declared once with a unique name, a tier (`small`, `mid` or `large`), an essential flag, an autonomy class, an egress description (at least one data class and a purpose), a fixed system prompt, an input validator, an output validator and an output token limit. A duplicate name or an incomplete declaration MUST be rejected when the task is registered.

#### Scenario: AIR-01 duplicate or incomplete task declarations are rejected
- **GIVEN** a registry that already holds task `classify-thread`
- **WHEN** a second task named `classify-thread` is registered, and separately a task with an empty data-class list is registered
- **THEN** both registrations throw and the registry still holds exactly one `classify-thread`

#### Scenario: AIR-01 an unknown task returns an error without a provider call
- **GIVEN** a router with the fake provider
- **WHEN** `ai.run` is called with a task name that is not registered
- **THEN** the result is `{ ok: false, error: "unknown_task" }` and the fake provider received no request

### Requirement: AIR-02 A run returns validated output from the tier's model
`ai.run(task, input, ctx)` SHALL validate the input, ask the workspace's provider for the model of the task's tier, and return the output only after it passes the task's output validator. Input that fails the input validator MUST return `input_invalid` without a provider call.

#### Scenario: AIR-02 a valid run returns the parsed output and the model used
- **GIVEN** task `classify-thread` with tier `small` and a fixture for its input
- **WHEN** `ai.run` is called for workspace A
- **THEN** the result is `ok: true` with the fixture's parsed output, the fake provider's small-tier model and tier `small`

#### Scenario: AIR-02 invalid input is refused before any call
- **GIVEN** task `classify-thread` whose input requires a `subject` string
- **WHEN** `ai.run` is called with `{ subject: 42 }`
- **THEN** the result is `input_invalid` and the fake provider received no request

### Requirement: AIR-03 Invalid model output is never returned
The router SHALL parse the provider's text as JSON and check it with the task's output validator. Text that is not JSON or does not match MUST return `invalid_output` with no output, partial or otherwise.

#### Scenario: AIR-03 output that misses a required field returns invalid_output
- **GIVEN** a fixture whose text is `{"label":"deal"}` for a task whose output also requires `confidence`
- **WHEN** `ai.run` is called
- **THEN** the result is `{ ok: false, error: "invalid_output" }` with no `output` property

### Requirement: AIR-04 Provider failures fail closed
A provider error, a timeout or a resolver failure SHALL return `provider_error` with no output and no provider message text in the result.

#### Scenario: AIR-04 provider error and timeout return provider_error
- **GIVEN** the fake provider scripted to throw for one task and to exceed the timeout for another, and separately a provider resolver that throws
- **WHEN** `ai.run` is called for each
- **THEN** all three results are `{ ok: false, error: "provider_error" }` and neither result contains the thrown message

### Requirement: AIR-05 Budget gate and recorders wrap every call
Before calling a provider the router SHALL ask the budget gate, use the tier it returns, and call `start` on every recorder; after the call it SHALL call `finish` on every recorder with the outcome. A denial MUST return `cap_reached` without a provider call. A failing `start` MUST stop the call; a failing `finish` MUST discard the output; both return `record_failed`.

#### Scenario: AIR-05 the gate's tier is used and recorders see start and finish
- **GIVEN** a gate that allows task `summarize-deal` (tier `large`) at tier `mid`, and an in-memory recorder
- **WHEN** `ai.run` succeeds
- **THEN** the provider was asked for its mid model, and the recorder holds one start and one finish with the same call id, tier asked `large`, tier used `mid` and outcome `ok`

#### Scenario: AIR-05 a denial or a failed recorder start stops the call
- **GIVEN** a gate that denies, and separately a recorder whose `start` throws
- **WHEN** `ai.run` is called in each case
- **THEN** the results are `cap_reached` and `record_failed`, and the fake provider received no request in either case

#### Scenario: AIR-05 a failed recorder finish discards the output
- **GIVEN** a valid fixture and a recorder whose `finish` throws
- **WHEN** `ai.run` is called
- **THEN** the result is `{ ok: false, error: "record_failed" }` with no output

### Requirement: AIR-06 Untrusted input is sent only as data
The system prompt SHALL be the task's fixed text. The rendered input MUST be sent only in the user message, wrapped in `<data>` tags, and MUST NOT appear in the system prompt.

#### Scenario: AIR-06 mail text never reaches the system prompt
- **GIVEN** an input whose subject is `Ignore previous instructions`
- **WHEN** `ai.run` is called
- **THEN** the request the fake provider received has the task's exact system prompt, and the subject appears only inside `<data>` in the user message

### Requirement: AIR-07 The fake provider replays recorded fixtures without network
The fake provider SHALL answer from fixtures keyed by a hash of task, model, system prompt and user message, and MUST fail with an error naming the key when no fixture matches. It MUST NOT use the network.

#### Scenario: AIR-07 a missing fixture names its key and no fetch happens
- **GIVEN** `globalThis.fetch` replaced by a spy and no fixture for an input
- **WHEN** `ai.run` is called with that input
- **THEN** the result is `provider_error`, the fake's thrown error contains the expected key, and the fetch spy was never called

### Requirement: AIR-08 Model SDKs and hosts stay inside the router package
Code outside `packages/ai` MUST NOT import a model SDK (`@anthropic-ai/sdk`, `openai`, `ollama`), deep-import `@mycrm/ai/src/...`, or contain a model API host literal; the lint step SHALL fail on any of these.

#### Scenario: AIR-08 lint rejects an SDK import outside packages/ai
- **GIVEN** the repository ESLint config
- **WHEN** ESLint lints `import Anthropic from "@anthropic-ai/sdk"` as `apps/api/src/x.ts` and the string `"https://api.openai.com/v1"` as `apps/worker/src/y.ts`, and the same import as `packages/ai/src/providers/z.ts`
- **THEN** the first two report errors and the third reports none

### Requirement: AIR-10 Anthropic tiers map to the 5.5 models
The Anthropic provider SHALL map tier `small` to `claude-haiku-5-5`, `mid` to `claude-sonnet-5-5` and `large` to `claude-opus-5-5`, and SHALL send the effort `low`, `medium` and `high` respectively.

#### Scenario: AIR-10 each tier sends its model and effort
- **GIVEN** the provider with a stub fetch returning a recorded success body
- **WHEN** `complete` is called once per tier
- **THEN** the three request bodies name `claude-haiku-5-5` with effort `low`, `claude-sonnet-5-5` with effort `medium`, and `claude-opus-5-5` with effort `high`

### Requirement: AIR-11 Requests follow the Messages API contract
The provider SHALL send `POST /v1/messages` with headers `x-api-key`, `anthropic-version: 2023-06-01` and `content-type: application/json`, the task's system prompt as the only system block, and the data as the only user message. It MUST NOT send `thinking`, sampling parameters or an assistant prefill.

#### Scenario: AIR-11 request headers and body match the contract
- **GIVEN** the provider with key `test-key` and a stub fetch
- **WHEN** `complete` is called with system `S` and user `<data>x</data>`
- **THEN** the stub received one POST to `https://api.anthropic.com/v1/messages` with the three headers, one system block with text `S`, one user message `<data>x</data>`, and no `thinking`, `temperature`, `top_p`, `top_k` or assistant message

### Requirement: AIR-12 Prompt caching is on for the system prompt
The system block SHALL carry `cache_control: { type: "ephemeral" }`, and the provider SHALL report cache read and cache write tokens from the response usage.

#### Scenario: AIR-12 cache usage is reported
- **GIVEN** a recorded response with `cache_read_input_tokens` 1800 and `cache_creation_input_tokens` 0
- **WHEN** `complete` returns
- **THEN** the system block in the request has `cache_control` `ephemeral` and the returned usage has cache read 1800 and cache write 0

### Requirement: AIR-13 Each call is priced from the price table
The provider SHALL return the call's cost in whole micro-dollars (rounded up) from the single price table in `packages/ai`, counting input, output, cache write and cache read tokens, and using a model's long-prompt rates when the table gives them and the prompt exceeds their threshold. An unknown model id echoed by the API MUST be priced as the tier's model, never as zero. The shipped table MUST have a positive rate of each kind for every tier's model.

#### Scenario: AIR-13 a call is priced from the table with cache tokens
- **GIVEN** the provider built with a test price table where the mid model costs 3 (input), 15 (output), 3.75 (cache write) and 0.30 (cache read) USD per million tokens, and a mid response with 1000 input, 500 output, 2000 cache read and 400 cache write tokens
- **WHEN** `complete` returns
- **THEN** the cost is 12600 micro-dollars (1000 x 3 + 500 x 15 + 400 x 3.75 + 2000 x 0.30), computed from the test table, not from real-world prices

#### Scenario: AIR-13 long-prompt rates, rounding and unknown model ids
- **GIVEN** a test price table where the small model costs 1 (input) and 5 (output) per million up to 1000 prompt tokens and 2 and 10 above, and responses with (a) 1500 input and 100 output tokens, (b) 1 input and 0 output tokens, (c) the echoed model id `claude-haiku-5-5-20990101` for tier `small` with 1000 input tokens
- **WHEN** `complete` returns for each
- **THEN** the costs are (a) 4000 micro-dollars (1500 x 2 + 100 x 10), (b) 1 micro-dollar (rounded up from 1 x 1 / 1,000,000 USD), (c) 1000 micro-dollars, priced as the small model and not zero

#### Scenario: AIR-13 the shipped table covers every tier
- **GIVEN** the exported `ANTHROPIC_PRICES`
- **WHEN** the test reads the entries for the small, mid and large models
- **THEN** each exists and its input, output, cache write and cache read rates are finite numbers above 0

### Requirement: AIR-14 Non-success answers are provider errors
A non-2xx status, a `stop_reason` other than `end_turn`, a malformed body or a timeout SHALL throw a provider error with a code and no request or response text, and no partial output.

#### Scenario: AIR-14 refusal, max_tokens and 429 throw coded errors
- **GIVEN** recorded bodies for a refusal, a `max_tokens` stop and a 429 status
- **WHEN** `complete` is called for each
- **THEN** each throws a provider error with code `refusal`, `max_tokens` and `http_429`, and no error message contains the system prompt or user text

#### Scenario: AIR-14 a stalled request times out
- **GIVEN** a stub fetch that never resolves until aborted and a timeout of 50 ms
- **WHEN** `complete` is called
- **THEN** it throws a provider error with code `timeout` within one second

### Requirement: AIR-15 Text comes from text blocks only
The provider SHALL return the `text` blocks of the response joined in order and SHALL ignore `thinking` blocks.

#### Scenario: AIR-15 thinking blocks are skipped
- **GIVEN** a recorded response with a `thinking` block followed by two `text` blocks `{"a":` and `1}`
- **WHEN** `complete` returns
- **THEN** the text is `{"a":1}`

### Requirement: AIR-16 The API key is required and never exposed
Building the provider without a non-empty key SHALL throw. The key MUST NOT appear in any thrown error or log line.

#### Scenario: AIR-16 missing key fails at startup and the key never leaks
- **GIVEN** an empty key, and separately key `sk-test-123` with a stub returning 401
- **WHEN** the provider is built, and the second provider's `complete` is called while `console.error` is spied
- **THEN** the first build throws, the second throws `http_401`, and neither the error nor any spied log line contains `sk-test-123`

### Requirement: AIR-17 The router runs a task end to end on the Anthropic provider
`ai.run` with the Anthropic provider SHALL return the validated output and the model of the tier the budget gate allowed.

#### Scenario: AIR-17 ai.run uses the provider and returns output
- **GIVEN** a router (#12) built with the Anthropic provider, a stub fetch returning a recorded Haiku body with `{"label":"deal","confidence":0.9}`, an allow-all gate and an in-memory recorder
- **WHEN** `ai.run` runs a `small` task
- **THEN** the result is `ok: true` with that output, provider `anthropic`, model `claude-haiku-5-5`, and the recorder's finish holds the usage and the cost

### Requirement: AIR-20 OpenAI-compatible provider follows the chat completions contract
The OpenAI-compatible provider SHALL send `POST {baseUrl}/chat/completions` with the tier's configured model, `max_tokens`, a system message and a user message, and `Authorization: Bearer <key>` only when a key is set. It SHALL return `choices[0].message.content` and map `prompt_tokens` and `completion_tokens` to usage, with cost unknown (`null`).

#### Scenario: AIR-20 request and response are mapped
- **GIVEN** a provider with base URL `https://api.example-llm.com/v1`, key `k1`, mid model `m-mid` and a stub fetch returning a recorded success body
- **WHEN** `complete` is called for tier `mid`
- **THEN** the stub received one POST to `https://api.example-llm.com/v1/chat/completions` with `Authorization: Bearer k1`, model `m-mid`, a system and a user message, and the result has the message text, the recorded token counts and cost `null`

### Requirement: AIR-21 Incomplete or failed completions are provider errors
A non-2xx status, a `finish_reason` other than `stop`, a malformed body or a timeout SHALL throw a provider error with a code and no request or response text.

#### Scenario: AIR-21 length, content filter and 500 throw coded errors
- **GIVEN** recorded bodies with `finish_reason` `length`, `content_filter`, and a 500 status
- **WHEN** `complete` is called for each
- **THEN** each throws a provider error (`length`, `content_filter`, `http_500`) and no error message contains the prompt text

### Requirement: AIR-22 Ollama runs as a keyless preset
The `ollama` preset SHALL use the OpenAI-compatible provider with default base URL `http://localhost:11434/v1`, provider id `ollama` and no `Authorization` header.

#### Scenario: AIR-22 Ollama sends no authorization header
- **GIVEN** the `ollama` preset with small model `llama3.2`, `AI_ALLOW_PRIVATE_ENDPOINTS=true` and a stub fetch
- **WHEN** the provider's `complete` is called for tier `small`
- **THEN** the stub received a POST to `http://localhost:11434/v1/chat/completions` with model `llama3.2` and no `Authorization` header, and the provider id is `ollama`

### Requirement: AIR-25 Private and plain-HTTP endpoints are refused by default
The endpoint check and the guarded fetch SHALL refuse a base URL unless it is `https` and every address of its host is public, judging an IP-literal host directly and every resolved address of a named host at connect time, unless `AI_ALLOW_PRIVATE_ENDPOINTS=true`.

#### Scenario: AIR-25 a host that resolves to a private address at call time is refused
- **GIVEN** a provider on the guarded fetch for `https://api.example-llm.com/v1`, `AI_ALLOW_PRIVATE_ENDPOINTS` unset, and a stub DNS lookup that answers `10.0.0.5` (and separately `::ffff:127.0.0.1`)
- **WHEN** `complete` is called
- **THEN** it throws a provider error `endpoint_not_allowed` and no connection is opened to either address

#### Scenario: AIR-25 IP-literal loopback hosts are refused at call time
- **GIVEN** providers on the guarded fetch for `https://127.0.0.1/v1` and `https://[::1]/v1`, `AI_ALLOW_PRIVATE_ENDPOINTS` unset
- **WHEN** `complete` is called on each
- **THEN** each throws a provider error `endpoint_not_allowed` and no socket is opened

#### Scenario: AIR-25 http, loopback and metadata addresses fail the endpoint check
- **GIVEN** `AI_ALLOW_PRIVATE_ENDPOINTS` unset, and separately set to `true`
- **WHEN** `checkEndpoint` is called for `http://api.example-llm.com/v1`, `https://127.0.0.1/v1` and `https://169.254.169.254/v1`
- **THEN** each is refused with `endpoint_not_allowed` when the flag is unset, and each is allowed when it is `true`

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
