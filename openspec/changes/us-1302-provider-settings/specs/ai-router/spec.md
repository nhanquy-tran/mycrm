## Purpose

The AI router is the one path for every model call: tasks declared once with a tier, output schema and egress description, run through `ai.run` with cost, cap and egress enforced in one place (ADR-0007).

## ADDED Requirements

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

### Requirement: AIR-26 Only admins manage the setting
`PUT` and `DELETE /api/settings/ai-provider` SHALL be allowed for admins only and SHALL be served by the running API. `DELETE` SHALL return the workspace to the platform provider. Every write SHALL be recorded in the audit log with the admin as actor.

#### Scenario: AIR-26 a member cannot change the provider and an admin can remove it
- **GIVEN** workspace A with an `openai-compatible` setting
- **WHEN** a member sends `PUT` and `DELETE`, and then an admin sends `DELETE`
- **THEN** the member gets 403 twice with the row unchanged, the admin gets 204, the row is gone and the next task runs on provider `anthropic`

#### Scenario: AIR-26 the routes answer through createApp with the aiSettings deps
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `aiSettings` deps that `main.ts` passes, and an admin session of workspace A
- **WHEN** the admin sends `GET /settings/ai-provider`
- **THEN** the response is 200 with `{ kind: "platform" }`, and an app built without the `aiSettings` deps answers 404

#### Scenario: AIR-26 an admin's PUT is audited with the admin as actor
- **GIVEN** an admin U of workspace A and the audit trigger of #10
- **WHEN** U sends `PUT` with kind `openai-compatible` and key `sk-live-abc`
- **THEN** `audit_events` has one `insert` event for table `ai_provider_settings` with actor kind `person` and actor U, and no column of it contains `sk-live-abc`

### Requirement: AIR-27 Provider settings are isolated per workspace
Rows in `ai_provider_settings` SHALL be visible and writable only within their workspace under row-level security, as the app role `mycrm_app`.

#### Scenario: AIR-27 another workspace and no workspace see nothing
- **GIVEN** settings rows for workspaces A and B, connected as the app role `mycrm_app`
- **WHEN** acting as A it selects all rows, updates B's row and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its row, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: AIR-28 Refused endpoints are never saved or used
Saving a base URL that the endpoint check of AIR-25 refuses SHALL answer 400 `endpoint_not_allowed` and store nothing, and a run whose saved host now resolves to a non-public address SHALL fail with `provider_error`, unless `AI_ALLOW_PRIVATE_ENDPOINTS=true`.

#### Scenario: AIR-28 http, loopback and metadata addresses are refused on save
- **GIVEN** `AI_ALLOW_PRIVATE_ENDPOINTS` unset
- **WHEN** an admin saves base URLs `http://api.example-llm.com/v1`, `https://127.0.0.1/v1` and `https://169.254.169.254/v1`
- **THEN** each `PUT` returns 400 `endpoint_not_allowed` and no row is stored

#### Scenario: AIR-28 a saved host that now resolves privately fails the run
- **GIVEN** a saved setting whose host resolved to a public address at `PUT`, `AI_ALLOW_PRIVATE_ENDPOINTS` unset, and a stub DNS lookup that now answers `10.0.0.5`
- **WHEN** a task runs in that workspace through the router
- **THEN** the result is `provider_error`, no connection is opened and the platform Anthropic stub received no request
