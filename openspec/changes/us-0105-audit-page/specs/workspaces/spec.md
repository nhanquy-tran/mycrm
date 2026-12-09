## Purpose

Workspaces keep each company's data separate: tenancy tables, row-level security, the per-request workspace context, sign-in and sessions.

## ADDED Requirements

### Requirement: WSP-90 Admins see the audit log newest first
The Audit log page at `/audit` SHALL list the workspace's events newest first with time, actor, operation, table, row id and changed columns.

#### Scenario: WSP-90 events are listed with their actor
- **GIVEN** an admin and an API that returns three events: by person "Sam Lee", by an agent and by the system
- **WHEN** the admin opens `/audit`
- **THEN** three rows show in the API's order with actors "Sam Lee", "Agent" and "System" and their changed columns

#### Scenario: WSP-90 a person who left shows as a former member
- **GIVEN** an event with actor kind `person` and `actorName` null
- **WHEN** the page renders it
- **THEN** the actor cell shows "Former member"

### Requirement: WSP-91 Filters narrow the list and stay in the URL
The page SHALL filter by actor kind, table and date range, request only matching events from the API, and keep the filters in the URL query string.

#### Scenario: WSP-91 choosing a filter refetches and updates the URL
- **GIVEN** an admin on `/audit`
- **WHEN** they choose actor kind "System" and table `invitations`
- **THEN** the page calls `/api/audit?actorKind=system&table=invitations`, replaces the list with the result, and the URL query has the same two filters

#### Scenario: WSP-91 opening a filtered URL applies its filters
- **GIVEN** the URL `/audit?actorKind=agent&from=2026-12-01&to=2026-12-09`
- **WHEN** an admin opens it
- **THEN** the filter controls show those values and the first request carries `actorKind=agent` and the start of 1 December and end of 9 December as ISO times

#### Scenario: WSP-91 the audit client call builds the query and never throws
- **GIVEN** a fake fetch answering 200 with events, then 403, then 503, then rejecting
- **WHEN** `auditEvents({ actorKind: "system", table: "invitations", before: "c1" })` is called for each
- **THEN** every call requested `/api/audit?actorKind=system&table=invitations&before=c1&limit=50` with `credentials: "same-origin"`, and the results are ok, forbidden, error and error without throwing

### Requirement: WSP-92 More events load on request
The page SHALL show "Load more" while the API returns a `nextCursor`, and append the next page when it is used.

#### Scenario: WSP-92 load more appends the next page
- **GIVEN** a first page of 50 events with a `nextCursor`
- **WHEN** the admin clicks "Load more" and the API returns 10 events and no cursor
- **THEN** 60 rows show and "Load more" disappears

#### Scenario: WSP-92 a failed load more keeps the rows shown
- **GIVEN** a first page of 50 events with a `nextCursor`
- **WHEN** the admin clicks "Load more" and the API answers 503
- **THEN** the 50 rows stay, an inline alert is shown, and the request carried `before=<nextCursor>`

### Requirement: WSP-93 Only admins see events
Members and viewers MUST NOT see audit events or the header link; opening `/audit` MUST show "Only admins can see the audit log."

#### Scenario: WSP-93 a member gets the admins-only message
- **GIVEN** a signed-in member
- **WHEN** they open `/audit`
- **THEN** the page shows the admins-only message and no event rows, and the header has no "Audit log" link

### Requirement: WSP-94 Errors and empty results are explicit
On an API failure the page MUST show an error with Retry and no event rows; with no matching events it MUST say so.

#### Scenario: WSP-94 an API failure shows an error and no stale rows
- **GIVEN** an admin viewing events who changes a filter
- **WHEN** the API answers 503
- **THEN** the page shows an alert with Retry and no event rows

#### Scenario: WSP-94 no matching events
- **GIVEN** an admin and an API that returns no events
- **WHEN** the page loads
- **THEN** it shows "No events match these filters."
