## Purpose

The AI router is the one path for every model call: tasks declared once with a tier, output schema and egress description, run through `ai.run` with cost, cap and egress enforced in one place (ADR-0007).

## ADDED Requirements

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
