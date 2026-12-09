## Purpose

The brief tells a member what needs them today and which deals are at risk and why. This change adds its page, the home screen.

## ADDED Requirements

### Requirement: BRF-10 The home screen is the morning brief
At `/` a signed-in person SHALL see today's tasks from `GET /api/briefs/today`, each linking to its record, in the order the API returns them.

#### Scenario: BRF-10 the home page lists today's tasks with links
- **GIVEN** the brief has an overdue task linked to a contact and a due-today task linked to a deal
- **WHEN** `Root` renders at `/`
- **THEN** both titles show in order, linking to `/contacts/<id>` and `/deals/<id>`
- Test: `apps/web/src/BriefPage.test.tsx`

#### Scenario: BRF-10 a task with no link and an empty brief
- **GIVEN** a task with no contact, company or deal, and separately a brief with no tasks and no deals
- **WHEN** `Root` renders at `/`
- **THEN** the first title shows without a link, and the second shows "Nothing needs you today."
- Test: `apps/web/src/BriefPage.test.tsx`

### Requirement: BRF-11 At-risk deals show the reason and link to the deal
The page SHALL list each at-risk deal with its name linking to `/deals/<id>`, stage, company, reason labels, reason sentence and last activity, and SHALL show a notice when `truncated` is true.

#### Scenario: BRF-11 an at-risk deal shows its reasons and sentence
- **GIVEN** a deal with reasons `no_activity` and `overdue_tasks`, a last note 20 days ago and a reason sentence containing `<b>x</b>`
- **WHEN** `Root` renders at `/`
- **THEN** the name links to the deal, both labels show, the last activity shows, and the sentence shows as plain text
- Test: `apps/web/src/BriefPage.test.tsx`

#### Scenario: BRF-11 a deal with no activity and a truncated list
- **GIVEN** a deal with `lastActivity` null and `truncated` true
- **WHEN** `Root` renders at `/`
- **THEN** it shows "No recorded activity" and "More deals may be at risk than are shown."
- Test: `apps/web/src/BriefPage.test.tsx`

### Requirement: BRF-12 The brief page fails visibly and closed
The page SHALL send a person without a session to `/sign-in`, and on a server or network failure SHALL show an alert with a Retry button and no partial list.

#### Scenario: BRF-12 a 401 goes to sign-in
- **GIVEN** the brief call answers 401
- **WHEN** `Root` renders at `/`
- **THEN** it navigates to `/sign-in`
- Test: `apps/web/src/BriefPage.test.tsx`

#### Scenario: BRF-12 a failure shows an alert and Retry reloads
- **GIVEN** the brief call answers 503, then succeeds
- **WHEN** `Root` renders at `/` and the person presses Retry
- **THEN** the alert "We couldn't load your brief." shows with no tasks, and after Retry the brief shows
- Test: `apps/web/src/BriefPage.test.tsx`

### Requirement: BRF-13 The brief client calls the API
`createBriefApi` SHALL `GET /api/briefs/today` with same-origin credentials and map 200 to the view, 401 to `unauthenticated`, and any other status, a body whose `tasks` or `atRisk` is not an array or whose `truncated` is not a boolean, or a thrown error to `unavailable`.

#### Scenario: BRF-13 statuses map to results
- **GIVEN** a fetch that answers 200, 401, 503, a 200 with a body missing `atRisk`, a 200 whose `truncated` is the string "yes", and a throw
- **WHEN** `createBriefApi().get()` runs for each
- **THEN** results are `ok`, `unauthenticated`, `unavailable`, `unavailable`, `unavailable` and `unavailable`
- Test: `apps/web/src/api.test.ts`

### Requirement: BRF-14 The header links to the brief
The header SHALL include a "Brief" link to `/` for every role.

#### Scenario: BRF-14 a viewer sees the Brief link
- **GIVEN** a viewer signed in
- **WHEN** `Root` renders at `/tasks`
- **THEN** a "Brief" link with `href` `/` is in the header
- Test: `apps/web/src/WorkspaceHeader.test.tsx`
