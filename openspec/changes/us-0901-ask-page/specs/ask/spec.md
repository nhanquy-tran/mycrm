## Purpose
The ask capability answers a member's plain-words question over the workspace's records, facts, notes and released mail, and cites every source it used so the answer can be checked.

## ADDED Requirements

### Requirement: ASK-10 The web client asks and fails safe
The web ask client SHALL call `POST /api/ask` with `{ question }` and answer `answered` or `refused` only for a 200 with a well-formed body (`status`, `answer`, `citations`); it MUST map 400 to `invalid`, 401 to `signed_out`, 403 to `forbidden`, and every other status, bad body or network error to `unavailable`, never throwing.

#### Scenario: ASK-10 the client maps answers and fails safe
- **GIVEN** a stub fetch answering in turn 200 answered, 200 refused, 400, 401, 403, 503, a 200 with no `citations`, and a network error
- **WHEN** the client asks eight times
- **THEN** the results are `answered`, `refused`, `invalid`, `signed_out`, `forbidden`, `unavailable`, `unavailable`, `unavailable`, the request body is `{ "question": ... }`, and no call throws (test: `apps/web/src/api.test.ts`)

### Requirement: ASK-11 The page shows the answer with numbered sources
`/ask` SHALL show a question box and an Ask button; after an answered reply it MUST show the answer text and the sources as an ordered list in API order, each with its kind label and title, and before the first ask it MUST show neither.

#### Scenario: ASK-11 an answered question lists numbered sources
- **GIVEN** an API answering with an answer and three citations: a contact, a note and a mail
- **WHEN** the member types a question and presses Ask
- **THEN** the answer text is shown and an ordered list of three items shows each kind label and title in API order, and before the press no answer or list was on the page (test: `apps/web/src/AskPage.test.tsx`)

### Requirement: ASK-12 Sources open the record they came from
A source of kind `contact`, `company` or `deal` with a uuid id SHALL be a link to `/contacts/:id`, `/companies/:id` or `/deals/:id`; any other source (kind `note`, `fact` or `mail`, or an id that is not a uuid) MUST be plain text, not a link.

#### Scenario: ASK-12 record sources link and others do not
- **GIVEN** an answer citing a contact, a company, a deal, a note, a fact, a mail and a contact with id `not-a-uuid`
- **WHEN** the page shows the sources
- **THEN** the first three are links to `/contacts/<id>`, `/companies/<id>` and `/deals/<id>`, and the other four are text with no link (test: `apps/web/src/AskPage.test.tsx`)

### Requirement: ASK-13 A refused answer is shown as a refusal
When the reply is `refused`, or `answered` with no citations, the page SHALL show "I could not back that answer with your records." and MUST NOT show any answer text or sources.

#### Scenario: ASK-13 refusals and uncited answers show no answer
- **GIVEN** an API answering first `refused` with the text "model words", then `answered` with text "uncited words" and no citations
- **WHEN** the member asks twice
- **THEN** both times the refusal text is shown, neither "model words" nor "uncited words" is on the page, and no source list is shown (test: `apps/web/src/AskPage.test.tsx`)

### Requirement: ASK-14 Each failure has its own message
The page SHALL show in a `.alert` the message for the failure kind (`invalid`, `signed_out`, `forbidden`, `unavailable`), MUST keep the question text, and MUST clear any earlier answer.

#### Scenario: ASK-14 failures show messages and keep the question
- **GIVEN** an answered question already shown, then an API answering `forbidden`, then `unavailable`
- **WHEN** the member asks again twice
- **THEN** the earlier answer is gone, the alerts read "Your workspace does not allow asking questions." then "mycrm can't answer right now. Please try again.", and the question box still holds the text (test: `apps/web/src/AskPage.test.tsx`)

### Requirement: ASK-15 The question is checked before it is sent
The page SHALL send only a question of 1 to 500 characters after trimming, MUST send the trimmed text, and MUST show "Type a question of up to 500 characters." without calling the API for a blank or longer one.

#### Scenario: ASK-15 blank and long questions are not sent
- **GIVEN** a stub client that counts calls
- **WHEN** the member presses Ask with a blank box, then with 501 characters, then with `  who is Ana?  `
- **THEN** the first two show the message and make no call, and the third calls the client once with `who is Ana?` (test: `apps/web/src/AskPage.test.tsx`)

### Requirement: ASK-16 One question at a time and no stale reply
While a request is pending the page SHALL show "Thinking…" and disable the Ask button, and MUST ignore a reply that arrives after the page was left.

#### Scenario: ASK-16 pending state disables the button
- **GIVEN** a client whose reply is held until released
- **WHEN** the member presses Ask, tries again while pending, then the reply is released
- **THEN** "Thinking…" shows and the button is disabled while pending, the client was called once, and afterwards the answer shows and the button is enabled (test: `apps/web/src/AskPage.test.tsx`)

### Requirement: ASK-17 Answer text is never rendered as markup
The page SHALL render the answer, source titles and refusal as text, never as HTML, so mail or record text in them cannot add elements or links.

#### Scenario: ASK-17 markup in the answer stays text
- **GIVEN** an answer `<img src=x onerror=alert(1)> <a href="/evil">x</a>` and a source title `<b>Bold</b>`
- **WHEN** the page shows them
- **THEN** the page has no `img` element, no link to `/evil` and no `b` element, and the markup is visible as text (test: `apps/web/src/AskPage.test.tsx`)

### Requirement: ASK-18 The page is reached from the shell
`/ask` SHALL render the Ask page inside the signed-in shell for every role, and the header MUST have an "Ask" link to `/ask` for admin, member and viewer.

#### Scenario: ASK-18 route and header link
- **GIVEN** a signed-in admin, member and viewer, and a caller with no session
- **WHEN** each opens `/ask` and the header is rendered
- **THEN** the three roles see the question box and an "Ask" link to `/ask` in the header, and the caller with no session is sent to `/sign-in` (test: `apps/web/src/Root.test.tsx`, `apps/web/src/WorkspaceHeader.test.tsx`)
