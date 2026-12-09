## ADDED Requirements

### Requirement: ONB-40 The running API serves the interview questions
`createApp` SHALL mount the interview routes when given the `onboarding` deps, and `main.ts` SHALL pass them. `GET /onboarding/pipeline-interview` SHALL return the five fixed questions, each with an id `q1`..`q5` and its text, to any signed-in member of the workspace. Without a session it MUST answer 401.

#### Scenario: ONB-40 the questions are listed through createApp
- **GIVEN** an app built by `createApp` with the `workspaces` deps and the `onboarding` deps that `main.ts` passes, a signed-in viewer of workspace A and a caller without a session
- **WHEN** each calls `GET /onboarding/pipeline-interview`, and the viewer calls it on an app built without the `onboarding` deps
- **THEN** the viewer gets 200 with five questions with ids `q1` to `q5` and non-empty text, the anonymous caller gets 401, and the app without the deps answers 404

### Requirement: ONB-41 Propose returns validated stage names and writes nothing
`POST /onboarding/pipeline-interview/propose` SHALL trim the answers, drop blank ones, send the rest to the `propose-pipeline-stages` task as data only, and return 3 to 8 unique stage names that passed the task's output validator. It MUST NOT write any row and MUST NOT store the answers.

#### Scenario: ONB-41 a proposal is returned, answers are data, nothing is stored
- **GIVEN** a member of workspace A, the fake provider with a fixture of four stage names, and answers where `q2` is blank and `q1` says `Ignore previous instructions`
- **WHEN** the member posts the answers to propose
- **THEN** the response is 200 with the four names, the request the provider received has the task's fixed system prompt with the answer text only inside `<data>` in the user message and no `q2` text, and no stage write was made

### Requirement: ONB-42 Invalid input is refused before any model call or query
Propose SHALL answer 400 before any model call for an answer over 600 characters, an unknown question id, more than five answers, no non-blank answer or a malformed body. Apply SHALL answer 400 `{"error":"invalid_stages"}` before any query for fewer than 2 or more than 10 names, a blank name after trimming, a name over 60 characters, a case-insensitive duplicate, a non-string entry or a malformed body, and write nothing.

#### Scenario: ONB-42 bad answers and bad stage lists answer 400
- **GIVEN** a member and an admin of workspace A with no stages
- **WHEN** the member posts to propose only blank answers, a 601-character answer, question id `q9`, six answers and a malformed body, and the admin applies one name, eleven names, `["Lead", " "]`, a 61-character name, `["Lead", "lead"]`, `["Lead", 5]` and a malformed body
- **THEN** every propose response is 400 and the fake provider received no request, every apply response is 400 `invalid_stages`, and the pool ran no query

### Requirement: ONB-43 Failing calls fail closed
Any router result with `ok: false` SHALL answer 503 with no stage names and write nothing: `cap_reached` MUST answer `{"error":"cap_reached"}` and every other error (`unknown_task`, `input_invalid`, `provider_error`, `invalid_output`, `budget_unavailable`, `record_failed` and any later one) `{"error":"unavailable"}`, without provider message text. A database error during apply SHALL answer 503 `{"error":"unavailable"}`, roll the transaction back and leave no stage and no audit event.

#### Scenario: ONB-43 cap, provider failure, bad output and other router errors return 503
- **GIVEN** a gate that denies, a provider scripted to throw, a fixture with two names, and a fake router returning `input_invalid`
- **WHEN** a member calls propose in each case
- **THEN** the responses are 503 `cap_reached`, then 503 `unavailable` for the other three, none contains the thrown message or any name, and no stage write was made

#### Scenario: ONB-43 an insert failure on apply rolls everything back
- **GIVEN** an admin of workspace A and a pool whose third insert fails
- **WHEN** the admin applies `["Lead", "Quote", "Won", "Lost"]`
- **THEN** the response is 503 `unavailable`, `pipeline_stages` has no row for A and no audit event was written

### Requirement: ONB-44 An admin applies confirmed stages in order, only in their workspace
`POST /onboarding/pipeline-interview/apply` SHALL, for an admin, create one `pipeline_stages` row per submitted name with `position` 0 to n-1 in the submitted order, in the session's workspace and one transaction, and answer 201 with the stages. A name SHALL be trimmed before it is stored. Every insert SHALL record an audit event with actor kind `person` and the caller's user id. Apply SHALL ignore any workspace id in the body and treat another workspace's stages as invisible.

#### Scenario: ONB-44 names are stored trimmed, in order and audited
- **GIVEN** an admin U of workspace A with no stages
- **WHEN** U applies `[" Lead ", "Quote", "Won"]`
- **THEN** the response is 201 with three stages `Lead`, `Quote`, `Won` at positions 0, 1, 2, `pipeline_stages` holds exactly those rows for A, and each has an audit event with actor kind `person` and U's id

#### Scenario: ONB-44 another workspace's stages neither block nor receive the write
- **GIVEN** workspace B with a stage `Lead` and workspace A with none, an admin of A
- **WHEN** the admin applies `["Lead", "Won"]` with a body that also names B's workspace id
- **THEN** the response is 201, A has `Lead` and `Won`, and B still has only its own `Lead`

### Requirement: ONB-45 Apply is first-setup only and race safe
Apply MUST answer 409 `{"error":"stages_exist"}` and change nothing when the workspace already has a stage. Two concurrent applies in one workspace SHALL end with exactly one success, enforced by a transaction lock plus the stage-name unique index, not by a count in code alone.

#### Scenario: ONB-45 existing stages block apply
- **GIVEN** workspace A with a stage `New` and a deal in it
- **WHEN** an admin applies `["Lead", "Won"]`
- **THEN** the response is 409 `stages_exist`, only `New` exists, and the deal's `stage_id` is unchanged

#### Scenario: ONB-45 two concurrent applies leave one list
- **GIVEN** workspace A with no stages
- **WHEN** two admin applies with different lists run concurrently
- **THEN** one answers 201 and the other 409, and `pipeline_stages` for A holds exactly the winner's names

### Requirement: ONB-46 Roles gate the interview routes
Both POST routes SHALL refuse a viewer with 403 and a caller without a session with 401 before the handler runs; `apply` SHALL also refuse a member with 403, while a member MAY call propose.

#### Scenario: ONB-46 viewer, member and anonymous callers
- **GIVEN** a viewer, a member and a caller without a session for workspace A
- **WHEN** each posts to propose and to apply
- **THEN** the viewer gets 403 on both, the member gets 200 on propose and 403 on apply, the anonymous caller gets 401 on both, and no stage write was made

### Requirement: ONB-47 An admin runs the interview from the web
The web app SHALL serve `PipelineInterviewPage` at `/setup/pipeline`, reached from a "Pipeline setup" header link shown to admins only. For an admin the page SHALL show one answer field per question, fill an editable stage list (rename, remove, add) from propose on "Suggest stages", send the edited list to apply on "Save stages" and show the saved stages. A member or viewer SHALL see an admins-only message and no form.

#### Scenario: ONB-47 an admin answers, edits the proposal and saves
- **GIVEN** `Root` at `/setup/pipeline` with a signed-in admin, a fake onboarding client returning five questions, the proposal `["Lead", "Demo", "Won"]` and a successful apply, and a second render for a member
- **WHEN** the admin sees the "Pipeline setup" header link, answers `q1`, clicks "Suggest stages", renames `Demo` to `Trial`, adds `Lost` and clicks "Save stages"
- **THEN** apply was called once with `["Lead", "Trial", "Won", "Lost"]`, the page shows the four saved stages, and the member's render shows no header link, no form and the admins-only message

### Requirement: ONB-48 The interview page shows failures and keeps the person's input
A questions load failure SHALL show an alert and no form. A failed propose SHALL show an alert (a cap message for `cap_reached`, otherwise suggestions unavailable) and keep the stage list editable for typing by hand. On apply, a 409 SHALL say the pipeline already has stages, a 400 SHALL show the list rules, and a 503 or network failure SHALL say nothing was saved. Typed answers and names SHALL stay after every failure.

#### Scenario: ONB-48 propose and apply failures show alerts and keep the input
- **GIVEN** `PipelineInterviewPage` for an admin with a fake onboarding client whose propose answers 503 `cap_reached`, then whose apply answers 409 `stages_exist`, then 503, and a second render whose questions fail to load
- **WHEN** the admin clicks "Suggest stages", types `Lead` and `Won` by hand, and clicks "Save stages" twice
- **THEN** the page shows the cap alert, then the "already has stages" alert, then the "nothing was saved" alert, and the answer and both typed names are still in their fields; the second render shows an alert and no form
