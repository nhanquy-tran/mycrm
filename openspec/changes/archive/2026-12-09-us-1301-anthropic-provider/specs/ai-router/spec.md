## Purpose

The AI router is the one path for every model call: tasks declared once with a tier, output schema and egress description, run through `ai.run` with cost, cap and egress enforced in one place (ADR-0007).

## ADDED Requirements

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
