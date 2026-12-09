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
The `ollama` kind SHALL use the OpenAI-compatible provider with default base URL `http://localhost:11434/v1`, provider id `ollama` and no `Authorization` header.

#### Scenario: AIR-22 Ollama sends no authorization header
- **GIVEN** an `ollama` setting with small model `llama3.2` and `AI_ALLOW_PRIVATE_ENDPOINTS=true`
- **WHEN** the resolved provider's `complete` is called for tier `small`
- **THEN** the stub received a POST to `http://localhost:11434/v1/chat/completions` with model `llama3.2` and no `Authorization` header, and the provider id is `ollama`

### Requirement: AIR-23 The workspace's key is encrypted at rest and write-only
A saved API key SHALL be stored only as AES-256-GCM ciphertext bound to the workspace id, and no API response SHALL contain the key or its ciphertext.

#### Scenario: AIR-23 the stored key is ciphertext and GET hides it
- **GIVEN** an admin of workspace A
- **WHEN** they `PUT` kind `openai-compatible` with key `sk-live-abc` and then `GET` the setting
- **THEN** the row's `api_key_ciphertext` does not contain `sk-live-abc`, decrypts to it with workspace A's associated data, and the `GET` body has `keySet: true` and no key or ciphertext

#### Scenario: AIR-23 a ciphertext copied to another workspace does not decrypt
- **GIVEN** workspace A's stored ciphertext copied into workspace B's row by the table owner
- **WHEN** a task runs in workspace B
- **THEN** the result is `provider_error` and no provider request was made

### Requirement: AIR-24 The resolver uses the workspace's choice and never falls back
The provider resolver SHALL return the platform Anthropic provider when the workspace has no setting and the workspace's provider when it has one. When the setting cannot be used, it MUST fail and MUST NOT fall back to the platform provider.

#### Scenario: AIR-24 no setting uses the platform provider, a setting uses its own
- **GIVEN** workspace A without a setting and workspace B with an `openai-compatible` setting
- **WHEN** a task runs in each through the router
- **THEN** A's call goes to provider `anthropic` with the platform key and B's call goes to provider `openai-compatible` at B's host with B's key

#### Scenario: AIR-24 an undecryptable key fails closed
- **GIVEN** workspace B's setting and a different `TOKEN_ENCRYPTION_KEY` than the one that encrypted it
- **WHEN** a task runs in workspace B
- **THEN** the result is `provider_error`, and neither the platform Anthropic stub nor B's endpoint stub received a request

### Requirement: AIR-25 Private and plain-HTTP endpoints are refused by default
Saving or using a base URL SHALL be refused unless it is `https` and every resolved address is public, unless `AI_ALLOW_PRIVATE_ENDPOINTS=true`.

#### Scenario: AIR-25 a host that resolves to a private address at call time is refused
- **GIVEN** a saved setting whose host resolved to a public address at `PUT`, `AI_ALLOW_PRIVATE_ENDPOINTS` unset, and a stub DNS lookup that now answers `10.0.0.5` (and separately `::ffff:127.0.0.1`)
- **WHEN** a task runs in that workspace through the guarded fetch
- **THEN** the result is `provider_error` and no connection is opened to either address

#### Scenario: AIR-25 http, loopback and metadata addresses are refused
- **GIVEN** `AI_ALLOW_PRIVATE_ENDPOINTS` unset
- **WHEN** an admin saves base URLs `http://api.example-llm.com/v1`, `https://127.0.0.1/v1` and `https://169.254.169.254/v1`
- **THEN** each `PUT` returns 400 `endpoint_not_allowed` and no row is stored

### Requirement: AIR-26 Only admins manage the setting
`PUT` and `DELETE /api/settings/ai-provider` SHALL be allowed for admins only. `DELETE` SHALL return the workspace to the platform provider.

#### Scenario: AIR-26 a member cannot change the provider and an admin can remove it
- **GIVEN** workspace A with an `openai-compatible` setting
- **WHEN** a member sends `PUT` and `DELETE`, and then an admin sends `DELETE`
- **THEN** the member gets 403 twice with the row unchanged, the admin gets 204, the row is gone and the next task runs on provider `anthropic`

### Requirement: AIR-27 Provider settings are isolated per workspace
Rows in `ai_provider_settings` SHALL be visible and writable only within their workspace under row-level security, as the app role `mycrm_app`.

#### Scenario: AIR-27 another workspace and no workspace see nothing
- **GIVEN** settings rows for workspaces A and B, connected as the app role `mycrm_app`
- **WHEN** acting as A it selects all rows, updates B's row and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its row, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows
