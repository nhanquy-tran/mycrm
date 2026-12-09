## MODIFIED Requirements

### Requirement: DEC-40 The web client lists and decides proposals
The web proposals client SHALL call `GET /api/proposals?status=pending` with an optional `limit` and `cursor`, and `POST /api/proposals/approve` or `POST /api/proposals/reject` with `{ ids }`; it MUST answer ok only for a 200 whose rows each have `evidenceQuote` as a non-blank string or null (removed), and MUST map every other status, a malformed body (blank, numeric or missing `evidenceQuote`) and a network error to an error result without throwing.

#### Scenario: DEC-40 the client maps answers and fails safe
- **GIVEN** a stub fetch answering in turn 200 with two rows and a next cursor, 503, a 200 with a row whose `evidenceQuote` is blank, a network error, then for a batch 200 with results including a `stale` outcome, 400, 403 and a network error
- **WHEN** the client lists four times (the first with a cursor and limit 50) and approves `[a, b]` once and rejects `[a]` three times
- **THEN** the list URL carries `status=pending`, the limit and the cursor, the lists answer ok with the rows and cursor then three errors, the batch bodies are `{ "ids": [...] }` to the approve and reject paths, and the batches answer ok with the results (the `stale` one intact) then three errors, with no exception (test: `apps/web/src/api.test.ts`)

#### Scenario: CAP-93 the client accepts a null quote and rejects a bad one
- **GIVEN** a stub fetch answering 200 with a row whose `evidenceQuote` is null, then 200 with a row whose `evidenceQuote` is a number, then 200 with a row where it is missing
- **WHEN** the client lists three times
- **THEN** the first answers ok with the row and `evidenceQuote` null, the other two answer an error result (test: `apps/web/src/api.test.ts`)

### Requirement: DEC-41 The inbox shows pending proposals with their evidence quote
`/inbox` SHALL show, for a member or admin, the pending proposals newest first, each with its action class label, summary, evidence quote and source type, and a Load more control while the API returns a next cursor; summary and quote MUST be rendered as plain text, never as HTML or links. A row whose `evidenceQuote` is null SHALL show "Source removed" in place of the quote, with no quote element, and keep its summary, class label, source type and select checkbox.

#### Scenario: DEC-41 rows show class, summary, quote and source, and Load more appends
- **GIVEN** a member and a client answering a first page of two proposals (one whose quote is `<b>Call me</b> https://x.test`) with a cursor, then a second page of one
- **WHEN** the page loads and the member clicks Load more
- **THEN** three rows show in API order with their class labels, summaries, quotes and source types, the quote shows the literal text with no `b` element and no link, the second list call carries the cursor, and Load more is gone (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-41 an empty inbox says so
- **GIVEN** a member and a client answering no rows
- **WHEN** the page loads
- **THEN** it shows "Nothing waiting for you." and no approve or reject button (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-41 the empty state waits for the last page
- **GIVEN** a member and a client answering an empty first page with a cursor, then a page of one proposal with a cursor, then a page of one proposal with no cursor
- **WHEN** the page loads, and the member approves the only loaded row
- **THEN** the next page loads by itself without "Nothing waiting for you.", and after the approval empties the list the following page loads by itself with the cursor; "Nothing waiting for you." shows only when no cursor is left (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: DEC-41 a page loaded during a batch does not bring back decided rows
- **GIVEN** a member, a first page of two proposals with a cursor, and a second page that answers late with one of them and a new one
- **WHEN** the member clicks Load more, approves the first row before the second page answers, and then it answers
- **THEN** the approved row stays gone and the new row shows (test: `apps/web/src/InboxPage.test.tsx`)

#### Scenario: CAP-94 a proposal with a removed quote shows Source removed and can be decided
- **GIVEN** a member and a client answering two rows, one with `evidenceQuote` null and one with a quote
- **WHEN** the page loads, and the member selects the null-quote row and approves it
- **THEN** that row shows its summary, class label, source type and "Source removed" with no `blockquote`, the other row shows its quote, and the approve call carries the null-quote row's id (test: `apps/web/src/InboxPage.test.tsx`)
