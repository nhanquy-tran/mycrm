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
