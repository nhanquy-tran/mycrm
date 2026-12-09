## ADDED Requirements

### Requirement: MEM-50 Weekly reviews are recorded once per workspace and week
The database SHALL have a `memory_reviews` table owned by `memory` with `id`, `workspace_id`, `week_start`, unique `(workspace_id, week_start)`, forced RLS on the `app.workspace_id` policy and the ADR-0010 audit trigger; `mycrm_app` MUST have only select, insert and update of `status`, `attempts`, `proposed`, `code`, `started_at` and `finished_at`, and no delete grant.

#### Scenario: MEM-50 migration creates the table with forced RLS, column grants and the audit trigger
- **GIVEN** all migrations have run
- **WHEN** the test reads the catalog and, as `mycrm_app`, updates `week_start` and deletes a row
- **THEN** RLS is enabled and forced, the audit trigger, the primary key on `id` and the unique key exist, an unknown `status` violates a check, and both the update and the delete fail with SQLSTATE 42501

### Requirement: MEM-51 The review sends the week's facts as data and keeps only valid changes
`runPlaybookReview` SHALL send the router task `memory.review` (mid tier) at most 50 active (not retired) `ai` facts recorded in the last 7 days, each as id, predicate and object, with the current playbook, only as the task's data input; it MUST keep a change only when its section is `audience`, `approach` or `stages`, its trimmed body is 1 to 2000 characters and differs from the current body, and it cites 1 to 5 fact ids that were in the input.

#### Scenario: MEM-51 valid changes become proposals and invalid ones are dropped
- **GIVEN** workspace A with three `ai` facts from this week, one from eight days ago, one from this week that a person corrected (retired), and a recorded provider answer with one valid change, one for section `pricing`, one citing an unknown fact id and one with a blank body
- **WHEN** `runPlaybookReview` runs
- **THEN** the prompt holds the three facts and neither the old nor the corrected one, mail text appears only inside the data wrapper, exactly one proposal exists, and the review row is `done` with `proposed` 1

#### Scenario: MEM-51 a week without facts makes no model call
- **GIVEN** workspace A with no fact recorded in the last 7 days
- **WHEN** `runPlaybookReview` runs
- **THEN** the provider is not called, no proposal exists and the review row is `done` with `proposed` 0

### Requirement: MEM-52 Every change is a settings proposal with copied evidence and never applies itself
Each kept change MUST become one `pending` `settings` proposal through `createProposal`, with payload kind `memory.playbook`, the current version as `baseVersion`, evidence copied from the first cited fact's stored evidence row, and a summary holding the section and the proposed body, and dedupe key `memory.review:<week_start>:<section>`; the review MUST NOT write a playbook version, and when `admit` refuses it SHALL make no model call and record `skipped` with code `not_admitted`.

#### Scenario: MEM-52 a change waits as a proposal with evidence and a repeat adds nothing
- **GIVEN** workspace A with `settings` at `suggest` and a change citing fact F whose evidence row has quote Q
- **WHEN** `runPlaybookReview` runs twice in the same week
- **THEN** one `pending` proposal exists whose summary holds the proposed body, with evidence quote Q and a payload holding the section, body and `baseVersion`, the playbook still has its old version, and the second run adds no proposal

#### Scenario: MEM-52 a settings class that is off stops the review before the model call
- **GIVEN** workspace A with the default `settings` level (`off`)
- **WHEN** `runPlaybookReview` runs with the `system` actor (the job)
- **THEN** the provider is not called, no proposal exists and the review row is `skipped` with code `not_admitted`

### Requirement: MEM-53 Approving a proposal appends a playbook version unless a person edited since
The `settings` approval dispatcher SHALL, for payload kind `memory.playbook`, through `applyPlaybookProposal` append the proposed body as the next version through `savePlaybookSection` with the approver as actor when the section's current version equals `baseVersion` on the approval's transaction, and otherwise MUST write nothing and throw `StaleProposalError` with code `playbook-changed`; any other kind or a malformed payload MUST fail the approval and leave the proposal pending.

#### Scenario: MEM-53 approval writes the next version
- **GIVEN** a pending `memory.playbook` proposal for section `approach` with `baseVersion` 2 and the section at version 2
- **WHEN** an admin approves it through the proposals route, and in a second case the handler runs on a client whose transaction is then rolled back
- **THEN** after the route version 3 of `approach` holds the proposed body with source `person` and the admin as actor and the proposal is `done`, and after the rollback the section is still at version 2 and no advisory lock on it is held

#### Scenario: MEM-53 a person's edit since the proposal makes it stale
- **GIVEN** a pending proposal with `baseVersion` 2 and the section edited by a person to version 3
- **WHEN** an admin approves it, and in another case the payload kind is `unknown.kind`
- **THEN** the first answers 409 `stale` with reason `playbook-changed`, the proposal is `rejected` and the section stays at version 3, and the second answers 503 `handler_failed` with the proposal still `pending`

### Requirement: MEM-54 A weekly job reviews each workspace once a week
`runPlaybookReviewTick` SHALL claim the current UTC week's row with one `insert ... on conflict` statement, list workspaces only through the security-definer function `list_review_workspaces`, which MUST return at most 10 workspace ids and nothing else, review a workspace again only when its row is `failed` or stale `running` with fewer than 3 attempts, never claim a `done` or `skipped` row, and MUST NOT let two concurrent ticks review the same workspace and week.

#### Scenario: MEM-54 two concurrent ticks review a workspace once
- **GIVEN** workspaces A and B with no review row this week, C with a `done` row, D with a `running` row started 11 minutes ago with 1 attempt, and a recorded provider
- **WHEN** `list_review_workspaces` is called as `mycrm_app` with no tenant set, two ticks run at the same time, a third runs afterwards, and a job-mode claim is tried for C
- **THEN** the function returns only uuid ids (A, B and D, not C) and `public` cannot execute it, A, B and D each have one review row for this week and the provider was called once for each, the third tick calls it for neither, and the claim for C returns no row and C's row is unchanged

### Requirement: MEM-55 An admin can run the review now
`POST /playbook/review` SHALL run `runPlaybookReview` for the session's workspace for an admin and answer 200 with the review status and the number of proposals; it MUST answer 401 without a session, 403 for a member or viewer, 409 `already_running` while another run holds the claim, and 503 `unavailable` for a database or provider failure, and it MUST take the workspace from the session only; an admin's run is admitted whatever the `settings` level.

#### Scenario: MEM-55 the route runs for admins and refuses others
- **GIVEN** an admin, a member, a viewer and a request without a session in workspace A
- **WHEN** each calls `POST /playbook/review`, and the admin calls it again while a fresh `running` row exists
- **THEN** the admin gets 200 with `status` and `proposed`, the member and viewer get 403, the anonymous call gets 401, and the second admin call gets 409 `already_running`

### Requirement: MEM-56 Failures leave no proposal and are recorded without content
The claim MUST commit before the router call, which runs outside any transaction. On `cap_reached` or `budget_unavailable` the review MUST be `skipped` with that code, and when the provider, the call record, the output validation or the database fails it MUST be `failed` with a code and the claimed attempt kept, in every case with no proposal and no mail or playbook text in the row, an error or a log line.

#### Scenario: MEM-56 a failing provider stores no proposal and a closed budget skips
- **GIVEN** workspace A with facts and `settings` at `suggest`, once with a provider that fails and once with the monthly cap reached
- **WHEN** `runPlaybookReview` runs in each case
- **THEN** the first review row is `failed` with code `provider_error` and `attempts` 1, a concurrent run-now during the provider call got 409 `already_running` at once, and the second `skipped` with code `cap_reached`, no proposal exists, and no fact text appears in the rows or in the thrown errors

### Requirement: MEM-57 Review rows and proposals are isolated by workspace
Workspace A MUST NOT read, claim or change workspace B's `memory_reviews` rows, a review run for A MUST read only A's facts and playbook, and a session with no workspace set SHALL see no rows and be unable to insert.

#### Scenario: MEM-57 another workspace and no tenant see and change nothing
- **GIVEN** review rows and facts in workspaces A and B
- **WHEN** A runs the review, B selects A's rows, and a session with no `app.workspace_id` selects and inserts
- **THEN** A's prompt holds only A's facts, B and the no-tenant select get no rows, and the no-tenant insert fails
