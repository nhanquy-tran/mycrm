## ADDED Requirements

### Requirement: ONB-30 Active deals are the recently updated deals
`listFirstValue` SHALL return at most 10 deals updated within the last 90 days, newest `updated_at` first (tie-break `id`), each with its stage name, company name and amount, null where unset.

#### Scenario: ONB-30 active deals are recent, ordered and limited
- **GIVEN** a workspace with 12 deals updated 1 to 12 days ago, one updated 100 days ago, and one deal with no stage, company or amount
- **WHEN** `listFirstValue` runs
- **THEN** it returns 10 deals newest first, none older than 90 days, and the deal without links has null stage, company and amount

### Requirement: ONB-31 Key contacts rank by active deals then recency
`listFirstValue` SHALL return at most 10 contacts ordered by the number of active deals linking them (descending), then `created_at` descending, then `id`, including contacts with no deals.

#### Scenario: ONB-31 contacts rank by deal count and include contacts without deals
- **GIVEN** contact A linked to two active deals, contact B linked to one active deal and one deal older than 90 days, and contact C newest with no deals
- **WHEN** `listFirstValue` runs
- **THEN** the order is A (dealCount 2), B (dealCount 1), C (dealCount 0)

### Requirement: ONB-32 The view reports readiness, backfill status and time since the import started
`GET /onboarding/first-value` SHALL return `ready` true when either list is non-empty, `elapsedSeconds` from the caller's backfill start to the request clock (null without a job), `withinTarget` true only when ready and `elapsedSeconds` is at most 900, and `backfillStatus` as the job's `running` or `done` (null without a job).

#### Scenario: ONB-32 readiness, backfill status and the 15-minute target
- **GIVEN** a running backfill started 900 seconds ago with one deal, a done backfill started 901 seconds ago with one deal, a running backfill started 60 seconds ago with no deals or contacts, and an active connection with no backfill row and one deal
- **WHEN** each is requested
- **THEN** they return `withinTarget` true, false, false and false, `ready` true, true, false and true, `elapsedSeconds` 900, 901, 60 and null, and `backfillStatus` `running`, `done`, `running` and null

### Requirement: ONB-33 Every failure has an HTTP answer
The route SHALL answer 401 without a session, 404 `not_connected` without an active Google connection, and 503 `unavailable` on a database failure, and MUST NOT return partial data on failure.

#### Scenario: ONB-33 401, 404 and 503
- **GIVEN** a request without a session, a signed-in member with no connection, and a member whose records read throws
- **WHEN** each calls `GET /onboarding/first-value`
- **THEN** the answers are 401, 404 `not_connected` and 503 `unavailable` with no deals or contacts in the body

### Requirement: ONB-34 The view is isolated per workspace
Deals and contacts SHALL come only from the context workspace under row-level security; a context without a workspace MUST see nothing.

#### Scenario: ONB-34 another workspace's records are never shown
- **GIVEN** deals and contacts in workspaces A and B, and a member of A
- **WHEN** `listFirstValue` runs as A, and again with no workspace set
- **THEN** only A's rows are returned, and the unset context returns empty lists

### Requirement: ONB-35 Contact names and cleared deal links never break the view
A contact's `fullName` SHALL be its first name, followed by a space and its last name when the last name is non-blank; a deal whose company or stage was deleted MUST give a null `companyName` or `stageName`, never an error.

#### Scenario: ONB-35 first-name-only contacts and deals with cleared links
- **GIVEN** a contact "Ana" with no last name and no email, a contact "Bao" "Tran", and a deal whose company and stage were deleted
- **WHEN** `listFirstValue` runs
- **THEN** the full names are "Ana" and "Bao Tran", Ana's email is null, and the deal is returned with null `companyName` and `stageName`

### Requirement: ONB-36 The panel shows the lists and the time to value
`FirstValuePanel` SHALL show the deals and contacts when ready, "Ready, N minutes since you connected" when `withinTarget`, and "Nothing yet; we are still reading your mail" when not ready, and MUST render nothing on `not_connected`.

#### Scenario: ONB-36 ready, not ready and not connected
- **GIVEN** a client resolving a ready view within target with two deals and one contact, then a not-ready view, and separately `not_connected`
- **WHEN** the panel renders in each case
- **THEN** it shows both lists and "Ready, 4 minutes since you connected", then the waiting text, and renders nothing for `not_connected`

### Requirement: ONB-37 The panel polls until ready and the import is done
`FirstValuePanel` SHALL call only `GET /onboarding/first-value`, every 5 seconds while the view is not ready or `backfillStatus` is `running`, and stop when ready with `backfillStatus` `done` or null, or on unmount.

#### Scenario: ONB-37 polling stops when ready and done
- **GIVEN** fake timers and a client resolving not ready with `backfillStatus` `running`, then ready with `running`, then ready with `done`; and separately a client resolving ready with `backfillStatus` null
- **WHEN** 20 seconds pass and each panel then unmounts
- **THEN** the first client was called three times at 0, 5 and 10 seconds, the second once at 0, no backfill client is called, and no later call occurs

### Requirement: ONB-38 A failed load keeps the lists and offers Retry
A failed load SHALL show an alert "We can't load your first records right now" with a Retry button, keep any lists already shown, and stop polling until Retry.

#### Scenario: ONB-38 failure after a successful load
- **GIVEN** a client resolving a ready view and then `unavailable`
- **WHEN** the second poll fails and the user clicks Retry
- **THEN** the alert shows with the earlier lists still visible, no polling continues, and Retry calls the client again

### Requirement: ONB-39 The first-value route is served by the running API and shown on the connections page
The route SHALL be mounted by `createApp` with the onboarding deps that `main.ts` passes, and `ConnectionsPage` SHALL render `FirstValuePanel` below the backfill panel.

#### Scenario: ONB-39 the route answers through createApp and the page renders the panel
- **GIVEN** an app built by `createApp` with the onboarding deps, a member with an active connection, and the connections page with fake clients
- **WHEN** the member requests `GET /onboarding/first-value` and the page renders
- **THEN** the response is 200 with `ready` false and empty lists, an app built without the deps answers 404, and the page contains the panel after the backfill panel
