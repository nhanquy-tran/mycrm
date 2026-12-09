## MODIFIED Requirements

### Requirement: MEM-54 A weekly job reviews each workspace once a week
`runPlaybookReviewTick` SHALL claim the current UTC week's row with one `insert ... on conflict` statement, list workspaces only through the security-definer function `list_review_workspaces`, which MUST return at most 10 workspace ids and nothing else, review a workspace again only when its row is `failed` or stale `running` with fewer than 3 attempts, never claim a `done` or `skipped` row, and MUST NOT let two concurrent ticks review the same workspace and week.

#### Scenario: MEM-54 two concurrent ticks review a workspace once
- **GIVEN** Pro workspaces A and B with no review row this week, C with a `done` row, D with a `running` row started 11 minutes ago with 1 attempt, and a recorded provider
- **WHEN** `list_review_workspaces` is called as `mycrm_app` with no tenant set, two ticks run at the same time, a third runs afterwards, and a job-mode claim is tried for C
- **THEN** the function returns only uuid ids (A, B and D, not C) and `public` cannot execute it, A, B and D each have one review row for this week and the provider was called once for each, the third tick calls it for neither, and the claim for C returns no row and C's row is unchanged
(test: `apps/api/src/capabilities/memory/review.db.test.ts`)

### Requirement: MEM-55 An admin can run the review now
`POST /playbook/review` SHALL run `runPlaybookReview` for the session's workspace for an admin on Pro or Team and answer 200 with `status` and `proposed`; it MUST answer 401 without a session, 403 for a member or viewer, 403 `plan_limit` on Free (PLN-25), 409 `already_running` while another run holds the claim, and 503 `unavailable` for a database or provider failure, and it MUST take the workspace from the session only; an admin's run is admitted whatever the `settings` level.

#### Scenario: MEM-55 the route runs for admins and refuses others
- **GIVEN** an admin, a member, a viewer and a request without a session in Pro workspace A
- **WHEN** each calls `POST /playbook/review`, and the admin calls it again while a fresh `running` row exists
- **THEN** the admin gets 200 with `status` and `proposed`, the member and viewer get 403, the anonymous call gets 401, and the second admin call gets 409 `already_running`
(test: `apps/api/src/capabilities/memory/review.db.test.ts`)

## ADDED Requirements

### Requirement: PLN-25 The weekly review needs Pro or Team
The weekly review MUST run only for a workspace whose `entitlements` have `weeklyMemoryReview`. On Free the route SHALL answer 403 `plan_limit` without claiming a review row, and the job MUST end that workspace's row `skipped` with code `plan_limit`, call no model and create no proposal, so it leaves `list_review_workspaces` for the week.

#### Scenario: PLN-25 the route refuses a Free admin
- **GIVEN** an admin in a Free workspace, one in a Pro workspace and one in a Team workspace, with a recorded provider
- **WHEN** each calls `POST /playbook/review`
- **THEN** the Free admin gets 403 `plan_limit`, no review row exists for that workspace and the provider was not called for it, and the Pro and Team admins get 200
(test: `apps/api/src/capabilities/memory/review-plan.db.test.ts`)

#### Scenario: PLN-25 the job skips Free workspaces without starving paid ones
- **GIVEN** 10 Free workspaces and 1 Pro workspace with facts, all with no review row this week, and a recorded provider
- **WHEN** `runPlaybookReviewTick` runs twice
- **THEN** the first tick leaves each Free row `skipped` with code `plan_limit`, `proposed` 0 and no model call for it, the second tick reviews the Pro workspace (one provider call, row `done`), and no Free workspace is called again; after one Free workspace is upgraded to Pro, the next tick reclaims its `skipped` row and reviews it
(test: `apps/api/src/capabilities/memory/review-plan.db.test.ts`)

### Requirement: PLN-26 An unreadable plan refuses the review
When the plan cannot be read, the route MUST answer 503 `unavailable` and the job MUST NOT call the model or leave a claimed row for that workspace.

#### Scenario: PLN-26 plan read failure fails closed
- **GIVEN** a database whose plan read fails, and a second healthy Pro workspace in the same tick
- **WHEN** an admin calls `POST /playbook/review` and `runPlaybookReviewTick` runs
- **THEN** the route answers 503 `unavailable`, the provider is not called for the failing workspace, no review row remains for it, and the tick reports the failure without the error text and still reviews the healthy workspace
(test: `apps/api/src/capabilities/memory/review-plan.db.test.ts`)
