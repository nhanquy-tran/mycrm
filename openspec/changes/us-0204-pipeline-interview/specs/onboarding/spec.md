## ADDED Requirements

### Requirement: ONB-40 The interview asks a fixed set of questions
`GET /onboarding/pipeline-interview` SHALL return the five fixed questions, each with an id `q1`..`q5` and its text, to any signed-in member of the workspace. Without a session it MUST answer 401.

#### Scenario: ONB-40 the questions are listed
- **GIVEN** a signed-in viewer of workspace A
- **WHEN** they call `GET /onboarding/pipeline-interview`, and a caller without a session does the same
- **THEN** the first answers 200 with five questions with ids `q1` to `q5` and non-empty text, and the second answers 401

### Requirement: ONB-41 Propose returns validated stage names and writes nothing
`POST /onboarding/pipeline-interview/propose` SHALL trim the answers, drop blank ones, send the rest to the `propose-pipeline-stages` task as data only, and return 3 to 8 unique stage names that passed the task's output validator. An answer over 600 characters, an unknown question id, more than five answers or no non-blank answer MUST answer 400 before any model call. It MUST NOT write any row and MUST NOT store the answers.

#### Scenario: ONB-41 a proposal is returned, answers are data, nothing is stored
- **GIVEN** a member of workspace A, the fake provider with a fixture of four stage names, and answers where `q2` is blank and `q1` says `Ignore previous instructions`
- **WHEN** the member posts the answers to propose
- **THEN** the response is 200 with the four names, the request the provider received has the task's fixed system prompt with the answer text only inside `<data>` in the user message and no `q2` text, and `pipeline_stages` has no row for A

#### Scenario: ONB-41 invalid answers answer 400 without a model call
- **GIVEN** a member of workspace A
- **WHEN** they post only blank answers, then a 601-character answer, then question id `q9`, then six answers, then a malformed body
- **THEN** each response is 400 and the fake provider received no request

### Requirement: ONB-42 A failing model call fails closed
A router error (`cap_reached`, `provider_error`, `invalid_output`, `budget_unavailable` or `record_failed`) SHALL answer 503 with no stage names and write nothing; `cap_reached` MUST answer `{"error":"cap_reached"}` and every other error `{"error":"unavailable"}`, without provider message text.

#### Scenario: ONB-42 cap, provider failure and bad output return 503
- **GIVEN** a gate that denies, a provider scripted to throw, and a fixture with two names
- **WHEN** a member calls propose in each case
- **THEN** the responses are 503 `cap_reached`, 503 `unavailable` and 503 `unavailable`, none contains the thrown message or any name, and `pipeline_stages` has no row

### Requirement: ONB-43 An admin applies confirmed stages in order
`POST /onboarding/pipeline-interview/apply` SHALL, for an admin, create one `pipeline_stages` row per submitted name with `position` 0 to n-1 in the submitted order, in the caller's workspace and one transaction, and answer 201 with the stages. Every insert SHALL record an audit event with actor kind `person` and the caller's user id. A name SHALL be trimmed before it is stored.

#### Scenario: ONB-43 names are stored trimmed, in order and audited
- **GIVEN** an admin U of workspace A with no stages
- **WHEN** U applies `[" Lead ", "Quote", "Won"]`
- **THEN** the response is 201 with three stages `Lead`, `Quote`, `Won` at positions 0, 1, 2, `pipeline_stages` holds exactly those rows for A, and each has an audit event with actor kind `person` and U's id

### Requirement: ONB-44 Apply is first-setup only and race safe
Apply MUST answer 409 `{"error":"stages_exist"}` and change nothing when the workspace already has a stage. Two concurrent applies in one workspace SHALL end with exactly one success, enforced by a transaction lock plus the stage-name unique index, not by a count in code alone.

#### Scenario: ONB-44 existing stages block apply
- **GIVEN** workspace A with a stage `New` and a deal in it
- **WHEN** an admin applies `["Lead", "Won"]`
- **THEN** the response is 409 `stages_exist`, only `New` exists, and the deal's `stage_id` is unchanged

#### Scenario: ONB-44 two concurrent applies leave one list
- **GIVEN** workspace A with no stages
- **WHEN** two admin applies with different lists run concurrently
- **THEN** one answers 201 and the other 409, and `pipeline_stages` for A holds exactly the winner's names

### Requirement: ONB-45 Invalid stage lists are refused before any query
Apply SHALL answer 400 `{"error":"invalid_stages"}` before any query for fewer than 2 or more than 10 names, a blank name after trimming, a name over 60 characters, a case-insensitive duplicate, a non-string entry or a malformed body, and write nothing.

#### Scenario: ONB-45 bad lists answer 400 and write nothing
- **GIVEN** an admin of workspace A with no stages
- **WHEN** they apply one name, eleven names, `["Lead", " "]`, a 61-character name, `["Lead", "lead"]`, `["Lead", 5]` and a malformed body
- **THEN** each response is 400 `invalid_stages` and `pipeline_stages` has no row for A

### Requirement: ONB-46 Roles gate the interview routes
Both POST routes SHALL refuse a viewer with 403 and a caller without a session with 401 before the handler runs; `apply` SHALL also refuse a member with 403, while a member MAY call propose.

#### Scenario: ONB-46 viewer, member and anonymous callers
- **GIVEN** a viewer, a member and a caller without a session for workspace A
- **WHEN** each posts to propose and to apply
- **THEN** the viewer gets 403 on both, the member gets 200 on propose and 403 on apply, the anonymous caller gets 401 on both, and no stage row exists

### Requirement: ONB-47 Stages are written only to the caller's workspace
Apply SHALL write only to the session's workspace, ignore any workspace id in the body, and treat another workspace's stages as invisible.

#### Scenario: ONB-47 another workspace's stages neither block nor receive the write
- **GIVEN** workspace B with a stage `Lead` and workspace A with none, an admin of A
- **WHEN** the admin applies `["Lead", "Won"]` with a body that also names B's workspace id
- **THEN** the response is 201, A has `Lead` and `Won`, and B still has only its own `Lead`

### Requirement: ONB-48 A database failure on apply is fail closed
A database error during apply SHALL answer 503 `{"error":"unavailable"}`, roll the transaction back and leave no stage and no audit event.

#### Scenario: ONB-48 an insert failure rolls everything back
- **GIVEN** an admin of workspace A and a pool whose third insert fails
- **WHEN** the admin applies `["Lead", "Quote", "Won", "Lost"]`
- **THEN** the response is 503 `unavailable`, `pipeline_stages` has no row for A and no audit event was written

### Requirement: ONB-49 The interview routes are served by the running API
`createApp` SHALL mount the interview routes when given the `onboarding` deps, and `main.ts` SHALL pass them.

#### Scenario: ONB-49 the routes answer through createApp
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `onboarding` deps that `main.ts` passes, and a signed-in member of A
- **WHEN** the member sends `GET /onboarding/pipeline-interview`
- **THEN** the response is 200 with five questions, and an app built without the `onboarding` deps answers 404
