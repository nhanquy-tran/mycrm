## Purpose

The AI router is the one path for every model call: tasks declared once with a tier, output schema and egress description, run through `ai.run` with cost, cap and egress enforced in one place (ADR-0007).

## ADDED Requirements

### Requirement: AIR-40 A row is written before data leaves
For every call that reaches a provider, the egress recorder SHALL insert one `ai_egress_log` row with task, purpose, autonomy class, data classes, provider, endpoint host, model, tier requested and used, actor and start time, committed before the provider is called.

#### Scenario: AIR-40 the row exists when the provider is called
- **GIVEN** workspace A, task `classify-thread` (data classes `mail_metadata`, `mail_body`) and a fake provider that queries `ai_egress_log` for the call id when it is called
- **WHEN** `ai.run` runs the task for user U
- **THEN** the provider's query found one row with outcome `started`, provider `fake`, the model, tier `small`, both data classes, actor kind `person` and actor U

### Requirement: AIR-41 The row is completed with outcome, tokens and cost
After the call the recorder SHALL set outcome, finish time, the four token counts and the cost (or null when unknown) on the same row; on failure it SHALL set the router's error code.

#### Scenario: AIR-41 success and provider error both complete the row
- **GIVEN** one fixture with usage 1000 input, 200 output, cost 300 micro-dollars, and one scripted provider error
- **WHEN** both runs finish
- **THEN** the first row has outcome `ok`, the token counts, cost 300 and a finish time; the second has outcome `provider_error`, error code `provider_error` and null tokens

### Requirement: AIR-42 The log never holds content
No `ai_egress_log` column SHALL contain prompt, input, output or provider error text.

#### Scenario: AIR-42 a distinctive input string appears in no column
- **GIVEN** an input whose body is `zebra-quartz-7731` and a fixture whose output label is `marmot-velvet-42`
- **WHEN** `ai.run` succeeds, and a second run with the provider scripted to throw `boom zebra-quartz-7731` fails
- **THEN** casting every column of both rows to text finds neither `zebra-quartz-7731`, `marmot-velvet-42` nor `boom`

### Requirement: AIR-43 A failed log write stops or discards the call
When the insert fails the provider MUST NOT be called; when the update fails the output MUST be discarded. Both return `record_failed`.

#### Scenario: AIR-43 insert failure means no egress, update failure discards output
- **GIVEN** an `inWorkspace` port that throws on the egress insert, and separately one that throws only on the update
- **WHEN** `ai.run` is called in each case
- **THEN** the first result is `record_failed` and the fake provider received no request; the second is `record_failed` with no `output` property

### Requirement: AIR-44 History cannot be rewritten by the app
The app role SHALL NOT delete rows and SHALL update only the outcome, error code, finish time, token and cost columns.

#### Scenario: AIR-44 delete and identity-column updates are refused
- **GIVEN** a finished row in workspace A, connected as the app role `mycrm_app` acting as A
- **WHEN** it deletes the row, and updates its `provider` to `other`
- **THEN** both fail with SQLSTATE `42501` and the row is unchanged

### Requirement: AIR-45 Admins read the log page by page
`GET /api/ai/egress` SHALL return the workspace's rows newest first, filtered by optional date range and task, at most 100 per page with a cursor for the next page, to admins only, and SHALL be served by the running API.

#### Scenario: AIR-45 pages are bounded and members are refused
- **GIVEN** 120 rows in workspace A
- **WHEN** an admin requests `limit=100`, then the next page with the returned cursor, and a member requests the first page
- **THEN** the admin gets 100 rows newest first and then 20 rows with `next: null`, with no row repeated, and the member gets 403

#### Scenario: AIR-45 the egress route answers through createApp with the aiEgress deps
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `aiEgress` deps that `main.ts` passes, and an admin session of workspace A with no egress rows
- **WHEN** the admin sends `GET /ai/egress`
- **THEN** the response is 200 with `{ rows: [], next: null }`, and an app built without the `aiEgress` deps answers 404

### Requirement: AIR-46 Egress rows are isolated per workspace
Rows in `ai_egress_log` SHALL be visible and writable only within their workspace under row-level security, as the app role `mycrm_app`.

#### Scenario: AIR-46 another workspace and no workspace see nothing
- **GIVEN** egress rows for workspaces A and B, connected as the app role `mycrm_app`
- **WHEN** acting as A it selects all rows, updates the outcome of B's row and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its rows, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: AIR-47 Egress writes are audited with their actor
Every insert and update of an `ai_egress_log` row SHALL be recorded by the ADR-0010 audit trigger with actor `system` for a run without a user and the person for a run by a signed-in user.

#### Scenario: AIR-47 a job's egress row is audited as system and a user's run as the person
- **GIVEN** workspace A with the audit trigger of #10, the fake provider, and user U
- **WHEN** one task runs without `actorUserId` and one runs with `actorUserId` U
- **THEN** `audit_events` has an `insert` and an `update` event for each run's `ai_egress_log` row, those of the first with actor kind `system` and no actor id and those of the second with actor kind `person` and actor U
