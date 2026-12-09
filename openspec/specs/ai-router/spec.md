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
