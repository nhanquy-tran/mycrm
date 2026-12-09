## ADDED Requirements

### Requirement: REC-30 The deals page lists, pages and reports failures
The deals page at `/deals` SHALL list deals in the API's order with name, stage name, amount and company, show an empty state, append the next page under "Load more", and show an alert with Retry when the first load fails, keeping rows already shown when a later page fails. A deal with no stage SHALL show "No stage" and a null amount an empty cell.

#### Scenario: REC-30 the deals page lists deals with stage names and loads more
- **GIVEN** a records client whose first deals page has two deals (one with no stage, one with a stage and amount) and a `next` cursor, and a second page with one deal
- **WHEN** a member opens `/deals` and presses "Load more"
- **THEN** the rows show the names, "No stage" for the first deal, the stage name and amount for the second, the third row is appended and "Load more" disappears; an empty first page shows an empty state instead

#### Scenario: REC-30 failed deal loads show an alert and keep the rows
- **GIVEN** a records client whose first list call fails, then succeeds on Retry, and whose load-more call fails
- **WHEN** a member opens `/deals`, presses Retry, then presses "Load more"
- **THEN** the first failure shows an alert with no rows, Retry shows the rows, and the failed load-more keeps them with an inline alert

### Requirement: REC-31 A deal can be created and edited
The deal form SHALL post `name`, `amount` and the chosen stage, company and contact, navigate to the new deal's detail, and on a 400 or 409 show the API's message and keep the inputs. Edit SHALL prefill from the fetched deal, PATCH and return to the detail. The client SHALL map 200, 201, 400, 404, 409 and 503 to an ok or error result and never throw.

#### Scenario: REC-31 creating a deal posts and opens its detail
- **GIVEN** a member and a records client with stages, companies and contacts
- **WHEN** the member fills `Expansion`, amount `1200.50`, picks a stage and a company, and saves
- **THEN** the client receives one create with those values and an empty contact sent as null, and the page shows the new deal's detail

#### Scenario: REC-31 a rejected deal create shows the error and keeps the inputs
- **GIVEN** a records client whose create answers 400 with an amount message
- **WHEN** the member saves a deal with amount `abc`
- **THEN** the message is shown, the inputs keep their values and no navigation happens

#### Scenario: REC-31 editing a deal prefills and saves
- **GIVEN** an existing deal `Expansion`
- **WHEN** the member opens `/deals/:id/edit`, changes the name and saves
- **THEN** the form was prefilled, one update carries the new name, and the page returns to the detail

### Requirement: REC-32 A deal's detail shows every field
The deal detail SHALL show name, stage, amount, company and contact, and a missing or non-uuid id SHALL show "Deal not found." (without a request for a non-uuid).

#### Scenario: REC-32 the deal detail shows every field and a missing deal says not found
- **GIVEN** a deal with all fields set, one id the API answers 404 for, and the path `/deals/not-a-uuid`
- **WHEN** a member opens each
- **THEN** the first shows every field, the 404 and the non-uuid path show "Deal not found.", and the non-uuid path made no request

### Requirement: REC-33 Tasks can be listed and created with one link
The tasks page at `/tasks` SHALL list tasks with title, due time, linked record kind and a done state, with the same load-more and failure behaviour as REC-30. The task form SHALL post the title, an optional due time and exactly one link key (`dealId`, `contactId` or `companyId`) chosen by kind and target, and SHALL show the API's message and keep the inputs on a 400.

#### Scenario: REC-33 the tasks page lists tasks and shows empty cells for missing due times
- **GIVEN** a records client with a task due and linked to a deal, and a task with no due time linked to a company
- **WHEN** a member opens `/tasks`
- **THEN** both rows show title and link kind, the second shows an empty due cell, and no "null" or "Invalid Date" text appears

#### Scenario: REC-33 creating a task sends exactly one link and a rejected one keeps the inputs
- **GIVEN** a records client with deals, contacts and companies, and a create that answers 400 `invalid_link` on its second call
- **WHEN** the member creates `Call back` with kind Deal and a deal, then submits again
- **THEN** the first create body has `dealId` and no other link key and the list is shown; the failed submit shows the message and keeps the inputs

### Requirement: REC-34 A task can be edited and completed
Edit SHALL prefill the task and send link keys only when the kind or target changed, as one non-null key. The done toggle SHALL PATCH only `completedAt` (the current time, or null to reopen) and update the row from the response; a failure SHALL leave the row unchanged with an inline alert.

#### Scenario: REC-34 completing, reopening and moving a task
- **GIVEN** an open task linked to a deal, and a client whose second toggle fails
- **WHEN** the member toggles done, toggles again, then edits the task changing only its title, then edits it changing the link to a contact
- **THEN** the first toggle sends only `completedAt` with a time and the row shows done, the failed toggle keeps it done with an alert, the title edit sends no link key, and the link edit sends only `contactId`

### Requirement: REC-35 The deals and tasks pages are wired into the shell and role-gated
The header SHALL show "Deals" and "Tasks" links to every signed-in role, and `Root` SHALL route the seven paths to the pages. Viewers SHALL see lists and details without create, edit or done controls; the API role check remains the enforcement.

#### Scenario: REC-35 the header links and routes reach the deals and tasks pages
- **GIVEN** a signed-in member
- **WHEN** the member follows "Deals" and "Tasks" in the header
- **THEN** `/deals` and `/tasks` render their lists inside the shell

#### Scenario: REC-35 a viewer reads but sees no create, edit or done controls
- **GIVEN** a signed-in viewer
- **WHEN** the viewer opens the deals list, a deal detail and the tasks list
- **THEN** the rows and fields show, and there is no New, Edit or done control
