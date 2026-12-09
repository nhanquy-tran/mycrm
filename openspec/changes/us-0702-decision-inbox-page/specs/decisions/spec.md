## ADDED Requirements

### Requirement: DEC-40 The web client lists and decides proposals
The web proposals client SHALL call `GET /api/proposals?status=pending` with an optional `limit` and `cursor`, and `POST /api/proposals/approve` or `POST /api/proposals/reject` with `{ ids }`; it MUST answer ok only for a 200 with a well-formed body, where every row has a non-blank `evidenceQuote`, and MUST map every other status, a malformed body and a network error to an error result without throwing.

#### Scenario: DEC-40 the client maps answers and fails safe
- **GIVEN** a stub fetch answering in turn 200 with two rows and a next cursor, 503, a 200 with a row whose `evidenceQuote` is blank, a network error, then for a batch 200 with results including a `stale` outcome, 400, 403 and a network error
- **WHEN** the client lists four times (the first with a cursor and limit 50) and approves `[a, b]` once and rejects `[a]` three times
- **THEN** the list URL carries `status=pending`, the limit and the cursor, the lists answer ok with the rows and cursor then three errors, the batch bodies are `{ "ids": [...] }` to the approve and reject paths, and the batches answer ok with the results (the `stale` one intact) then three errors, with no exception (test: `apps/web/src/api.test.ts`)

### Requirement: DEC-41 The inbox shows pending proposals with their evidence quote
`/inbox` SHALL show, for a member or admin, the pending proposals newest first, each with its action class label, summary, evidence quote and source type, and a Load more control while the API returns a next cursor; summary and quote MUST be rendered as plain text, never as HTML or links.

#### Scenario: DEC-41 rows show class, summary, quote and source, and Load more appends
- **GIVEN** a member and a client answering a first page of two proposals (one whose quote is `<b>Call me</b> https://x.test`) with a cursor, then a second page of one
- **WHEN** the page loads and the member clicks Load more
- **THEN** three rows show in API order with their class labels, summaries, quotes and source types, the quote shows the literal text with no `b` element and no link, the second list call carries the cursor, and Load more is gone (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-41 an empty inbox says so
- **GIVEN** a member and a client answering no rows
- **WHEN** the page loads
- **THEN** it shows "Nothing waiting for you." and no approve or reject button (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-42 The class filter narrows the loaded rows and their selection
The page SHALL filter the loaded rows by action class in the browser, and changing the filter MUST clear the selection of every row it hides.

#### Scenario: DEC-42 filtering hides rows and drops their selection
- **GIVEN** a member with loaded `merge` and `move_stage` proposals, both selected
- **WHEN** the member picks the class Merge and clicks Approve selected
- **THEN** only the `merge` row shows, no new list call was made, and the batch sends only the `merge` id (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-43 Batch approve and reject send the selected ids once and apply results per row
Approve selected and Reject selected SHALL send one batch request with the selected ids and stay disabled while it is in flight; rows answered `done`, `rejected`, `stale`, `not_pending` or `not_found` MUST be removed, and rows answered `refused`, `no_handler`, `failed` or an outcome the page does not know MUST stay listed and selected with their message.

#### Scenario: DEC-43 approve applies each outcome
- **GIVEN** a member with six selected rows and a batch that resolves only when the test releases it with `done`, `not_pending`, `stale`, `refused`, `failed` and `later_outcome`
- **WHEN** the member clicks Approve selected twice before the answer
- **THEN** one request was sent, the buttons were disabled while it was in flight, the first three rows are gone with "Some items were already decided." and "Some items were out of date and were rejected.", and the last three stay selected with "You can't approve this action.", "Couldn't complete. Try again." and "Couldn't complete. Try again." (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-43 reject removes the rejected rows
- **GIVEN** a member with two selected rows
- **WHEN** the member clicks Reject selected and the batch answers `rejected` for both
- **THEN** the request went to the reject call with both ids and both rows are gone (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-44 At most 50 rows are decided at once
The page MUST disable Approve selected and Reject selected when no row or more than 50 rows are selected, and show "Select at most 50 at a time." when more than 50 are selected.

#### Scenario: DEC-44 51 selected rows cannot be sent
- **GIVEN** a member with 51 loaded rows
- **WHEN** the member clicks "Select all shown", then clears one row
- **THEN** with 51 selected both buttons are disabled with the message and no request is sent; with 50 they are enabled (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-45 Failures keep the inbox safe
If the list fails the page MUST show "We can't load the inbox right now." with Retry and no rows; if a batch fails the page MUST keep every row and the selection and show "Couldn't save your decisions. Please try again."

#### Scenario: DEC-45 a failed load and a failed batch change nothing on screen
- **GIVEN** a member and a client whose first list fails, second list answers two rows, and batch answers error
- **WHEN** the page loads, the member clicks Retry, selects both rows and clicks Approve selected
- **THEN** first the load message and Retry show with no rows or buttons, then two rows show, and after the failed batch both rows are still listed and selected with the alert (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-46 Viewers cannot review proposals
For a viewer the page SHALL show "Only members and admins can review proposals." and MUST NOT call the proposals client.

#### Scenario: DEC-46 a viewer sees the message and no call is made
- **GIVEN** a viewer and a client that records calls
- **WHEN** the page loads
- **THEN** the message shows, no row or button shows, and the client was not called (test: `apps/web/src/InboxPage.test.tsx`)

### Requirement: DEC-47 The header links to the inbox with the pending count
The header SHALL show an "Inbox" link to `/inbox` for members and admins with the number of pending proposals from one list call of limit 100, read when the shell loads and again after each batch on `/inbox` that answered 200, "99+" when 100 rows come back, and no number for 0 rows or a failed call; a viewer MUST get no link and no call.

#### Scenario: DEC-47 count, 99+, failure and viewer
- **GIVEN** a header rendered for a member with a client answering 3 rows, then 100 rows, then an error, then for a viewer
- **WHEN** each header renders
- **THEN** the link reads "Inbox (3)", "Inbox (99+)" and "Inbox", each list call asked for `status=pending` and limit 100, and the viewer sees no Inbox link and made no call (test: `apps/web/src/WorkspaceHeader.test.tsx`)

#### Scenario: DEC-47 the count refreshes after a batch
- **GIVEN** a signed-in member at `/inbox` whose header reads "Inbox (2)" and a client whose next list answers 0 rows
- **WHEN** the member selects both rows and Approve selected answers `done` for both
- **THEN** the header makes one more list call and reads "Inbox" with no number (test: `apps/web/src/Root.test.tsx`)

### Requirement: DEC-48 The inbox route is in the signed-in shell
`/inbox` SHALL render the inbox page inside the signed-in shell with the session role.

#### Scenario: DEC-48 the route renders the inbox
- **GIVEN** a signed-in member and a proposals client answering one row
- **WHEN** Root renders at `/inbox`
- **THEN** the header and the inbox row show (test: `apps/web/src/Root.test.tsx`)
