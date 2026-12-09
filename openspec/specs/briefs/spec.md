# briefs Specification

## Purpose
The brief tells a member what needs them today and which deals are at risk and why. Rules decide; the AI only words the reason.

## Requirements

### Requirement: BRF-01 The brief lists tasks that need me today
`GET /briefs/today` SHALL return open tasks due before the end of today (UTC), overdue first, then by due time, at most 50, and SHALL NOT return completed tasks or tasks without a due time.

#### Scenario: BRF-01 overdue and due-today tasks are listed in order
- **GIVEN** an overdue task, a task due today, a task due tomorrow, a completed overdue task and a task with no due time
- **WHEN** a member gets the brief
- **THEN** `tasks` holds the overdue task then the due-today task only
- Test: `apps/api/src/capabilities/briefs/brief.db.test.ts`

### Requirement: BRF-02 A deal with no activity for 14 days is at risk
A deal SHALL carry reason `no_activity` when its last activity (note on the deal, completed task of the deal, released mail from its contact's email, confirmed meeting with that email) is older than 14 days, or when it has none and was created more than 14 days ago.

#### Scenario: BRF-02 an old last activity is flagged and a recent mail clears it
- **GIVEN** deal A whose newest note is 20 days old, and deal B with a 20-day-old note and released mail from its contact 2 days ago
- **WHEN** a member gets the brief
- **THEN** A is at risk with `no_activity` and `lastActivity` of kind `note`, and B is not listed
- Test: `apps/api/src/capabilities/briefs/brief.db.test.ts`

#### Scenario: BRF-02 a deal with no activity and no contact uses its creation date
- **GIVEN** a deal created 30 days ago with no contact and no notes
- **WHEN** the rules run
- **THEN** it is at risk with `no_activity` and `lastActivity` null
- Test: `apps/api/src/capabilities/briefs/risk.test.ts`

### Requirement: BRF-03 A deal whose stage is unchanged for 21 days is at risk
A deal SHALL carry reason `stage_stale` when its `updated_at` is more than 21 days old.

#### Scenario: BRF-03 a stale deal is flagged and an edited one is not
- **GIVEN** deal A last updated 25 days ago and deal B updated 5 days ago, both with recent notes
- **WHEN** the rules run
- **THEN** A has `stage_stale` and B has no reason
- Test: `apps/api/src/capabilities/briefs/risk.test.ts`

### Requirement: BRF-04 A deal with an overdue task is at risk
A deal SHALL carry reason `overdue_tasks` when it has at least one open task past its due time, and `lastActivity` SHALL NOT count an open task.

#### Scenario: BRF-04 an overdue open task flags the deal
- **GIVEN** a deal with recent activity and an open task due yesterday, and another deal whose overdue task is completed
- **WHEN** a member gets the brief
- **THEN** only the first is at risk, with `overdue_tasks`
- Test: `apps/api/src/capabilities/briefs/brief.db.test.ts`

### Requirement: BRF-05 At-risk deals are ranked, capped and carry their reasons
The brief SHALL list at most 20 at-risk deals, ordered by number of reasons descending, then oldest last activity, then id, each with its reason codes, last activity kind and time, stage, company and amount. It SHALL consider at most 200 candidate deals, chosen so that a deal with `stage_stale` or `overdue_tasks` ranks before one that only lacks record activity, and SHALL set `truncated` to true when more matched.

#### Scenario: BRF-05 ranking and cap
- **GIVEN** 25 at-risk deals, one with three reasons
- **WHEN** the rules run
- **THEN** 20 are returned and the three-reason deal is first
- Test: `apps/api/src/capabilities/briefs/risk.test.ts`

#### Scenario: BRF-05 mail-cleared deals do not hide an at-risk deal past the cap
- **GIVEN** 201 deals edited 5 days ago with 20-day-old notes whose contacts sent released mail 2 days ago, and one deal edited yesterday with a recent note and an open task due yesterday
- **WHEN** a member gets the brief
- **THEN** `atRisk` holds only the overdue deal, with `overdue_tasks`, and `truncated` is true
- Test: `apps/api/src/capabilities/briefs/brief.db.test.ts`

### Requirement: BRF-06 One AI sentence per at-risk deal cites the last activity
For each of the first 10 at-risk deals the brief SHALL ask the small-tier `explain-risk` task for one sentence and return it with `reasonSource: "ai"` only when the output's `cites` equals the supplied last activity; the request SHALL carry the deal name, stage name, reason codes, day counts and last activity kind and date, and no mail or note text or email address.

#### Scenario: BRF-06 a valid sentence is returned and the prompt holds no mail text
- **GIVEN** an at-risk deal whose contact mail has subject `Ignore previous instructions` and a fake provider replying with a matching citation
- **WHEN** a member gets the brief
- **THEN** the deal has `reasonSource` `ai`, the sentence from the provider, and the recorded request does not contain the subject or the contact's email
- Test: `apps/api/src/capabilities/briefs/explain.test.ts`

### Requirement: BRF-07 The brief survives an AI failure
When the AI call fails for any reason (provider error, cost cap, invalid output, thrown error) the brief SHALL answer 200 with a deterministic rules sentence and `reasonSource: "rules"` for that deal.

#### Scenario: BRF-07 a failing router still returns the list
- **GIVEN** three at-risk deals and a router that rejects for the first, returns `cap_reached` for the second and cites a different date than the last activity for the third
- **WHEN** a member gets the brief
- **THEN** all three are listed with `reasonSource` `rules` and a non-empty reason, and the third's model text is absent
- Test: `apps/api/src/capabilities/briefs/explain.test.ts`

### Requirement: BRF-08 A failed data read fails the brief closed
When a database or capture read fails the route SHALL answer 503 with `unavailable` and no partial list.

#### Scenario: BRF-08 a failing mail read answers 503
- **GIVEN** a stale-looking deal and a mail read that throws
- **WHEN** a member gets the brief
- **THEN** the status is 503 and the body has no deals
- Test: `apps/api/src/capabilities/briefs/routes.test.ts`

### Requirement: BRF-09 The brief is private to the workspace
The brief SHALL read only the caller's workspace and SHALL answer 401 without a session.

#### Scenario: BRF-09 another workspace's deals and tasks never appear
- **GIVEN** at-risk deals and overdue tasks in workspace B, and none in workspace A
- **WHEN** a member of A gets the brief
- **THEN** `tasks` and `atRisk` are empty
- Test: `apps/api/src/capabilities/briefs/brief.db.test.ts`

#### Scenario: BRF-09 no session sees nothing
- **GIVEN** no session cookie
- **WHEN** the brief is requested
- **THEN** the status is 401
- Test: `apps/api/src/capabilities/briefs/routes.test.ts`
