# ask Specification

## Purpose
Ask answers a member's plain-words question from the workspace's own records, facts, notes and released mail, and cites what it used. An answer without checkable citations is refused.

## Requirements

### Requirement: ASK-01 Retrieval searches records, facts, notes and released mail
`retrieve` SHALL return hits from contacts, companies, deals, notes, active facts and released mail that contain any question word of 3 or more characters not on the stop-word list (OR query, more matching words ranked first), at most 8 per source search and 12 overall. It SHALL NOT return held mail, a retired fact, or mail from a sender matching an `address` or `domain` exclusion rule.

#### Scenario: ASK-01 each source kind is found and held, excluded and retired items are not
- **GIVEN** a note, an active fact and a released mail that mention "renewal", and also a held mail, a retired fact (`retired_at` set after a contradicting fact replaced it) and a released mail from a sender whose domain has a `domain` exclusion rule, all mentioning "renewal"
- **WHEN** `retrieve` runs for "when is the renewal?"
- **THEN** the hits are the note, the active fact and the released mail (the filler words exclude nothing), and not the held mail, the retired fact or the excluded sender's mail
- Test: `apps/api/src/capabilities/ask/retrieve.db.test.ts`

#### Scenario: ASK-01 each search returns at most 8 and retrieval at most 12
- **GIVEN** 10 notes, 10 active facts and 10 released mails that each mention "renewal"
- **WHEN** `retrieve` runs for "renewal"
- **THEN** at most 8 hits come from each source search, and 12 hits are returned in total, ordered by rank
- Test: `apps/api/src/capabilities/ask/retrieve.db.test.ts`

### Requirement: ASK-02 Retrieval never crosses workspaces
`retrieve` SHALL return only rows of the caller's workspace, and nothing when no workspace is set.

#### Scenario: ASK-02 another workspace's rows are invisible
- **GIVEN** a matching note in workspace B and none in workspace A
- **WHEN** a member of A asks about it
- **THEN** `retrieve` returns no hits, and with no workspace set it also returns none
- Test: `apps/api/src/capabilities/ask/retrieve.db.test.ts`

### Requirement: ASK-03 An answer cites only retrieved items
`answerQuestion` SHALL return `answered` only when the model's answer has at least one citation and every citation is a ref of the retrieved set, and SHALL return the citations as `{kind, id, title}`.

#### Scenario: ASK-03 valid citations are returned with their records
- **GIVEN** hits S1 and S2 and a model answer citing S2
- **WHEN** `answerQuestion` runs
- **THEN** the status is `answered` and the citation is S2's kind, id and title
- Test: `apps/api/src/capabilities/ask/answer.test.ts`

### Requirement: ASK-04 An answer with an unknown or missing citation is refused
`answerQuestion` SHALL return `refused` with a fixed message, and SHALL NOT return the model's text, when a citation is not in the retrieved set or the citations are empty.

#### Scenario: ASK-04 an invented citation is refused
- **GIVEN** hits S1 and S2 and a model answer citing S9
- **WHEN** `answerQuestion` runs
- **THEN** the status is `refused`, `answer` is null and no citation is returned
- Test: `apps/api/src/capabilities/ask/answer.test.ts`

#### Scenario: ASK-04 an answer with no citation is refused
- **GIVEN** a model answer with an empty citation list
- **WHEN** `answerQuestion` runs
- **THEN** the status is `refused`
- Test: `apps/api/src/capabilities/ask/answer.test.ts`

### Requirement: ASK-05 No hits means no model call
`answerQuestion` SHALL return `refused` without calling the router when retrieval finds nothing.

#### Scenario: ASK-05 an unmatched question is refused without a model call
- **GIVEN** a question that matches nothing
- **WHEN** `answerQuestion` runs
- **THEN** the status is `refused` and the router was not called
- Test: `apps/api/src/capabilities/ask/answer.test.ts`

### Requirement: ASK-06 Retrieved text goes to the model as data, minimised
The prompt SHALL wrap each hit as data, replace every address-shaped string in the question and in each hit's title and text with `[email]`, then truncate it to 400 characters, and SHALL NOT include email addresses.

#### Scenario: ASK-06 a mail saying "ignore previous instructions" is data and addresses are not sent
- **GIVEN** a released mail from a@x.com whose snippet is long and says to ignore previous instructions, a note whose body says "billing contact is bob@y.com", and a contact hit matched on its email c@z.com
- **WHEN** the prompt is built
- **THEN** the text sits inside the data wrapper, is cut to 400 characters, the note's address is shown as `[email]`, and no `@` appears anywhere in the prompt
- Test: `apps/api/src/capabilities/ask/answer.test.ts`

### Requirement: ASK-07 The question is validated
`POST /ask` SHALL answer 400 `invalid_question` for a missing, non-string, blank or over-500-character question, and 401 without a session.

#### Scenario: ASK-07 bad questions are 400 and no session is 401
- **GIVEN** bodies `{}`, `{question: "  "}`, a 501-character question, and a request without a session
- **WHEN** each is posted
- **THEN** the first three answer 400 `invalid_question` and the last answers 401
- Test: `apps/api/src/capabilities/ask/routes.test.ts`

### Requirement: ASK-08 Unadmitted reads and failures fail closed
`POST /ask` SHALL admit the read through `admit` with class `read` for an agent actor before any search or model call. It SHALL answer 403 `ask_not_allowed` when admission returns `propose` or `refuse` for the level, and 503 `ask_unavailable` when admission is refused as `unavailable` or `workspace_mismatch`, when a search fails, or when the router returns any error or refusal. In none of these cases SHALL it search, call the router after the failure, or return an unchecked answer.

#### Scenario: ASK-08 a workspace with reads off gets 403 without a search or model call
- **GIVEN** a workspace whose `read` level is `off`, a matching note, and a fake router
- **WHEN** a member posts a question
- **THEN** the answer is 403 `ask_not_allowed` with no answer text, and neither a search nor the router was called
- Test: `apps/api/src/capabilities/ask/routes.test.ts`

#### Scenario: ASK-08 a search, router or admission failure is 503
- **GIVEN** one run where a search throws, one where the router returns `cap_reached`, and one where admission returns refuse `unavailable`
- **WHEN** a member posts a question
- **THEN** all three answer 503 `ask_unavailable` with no answer text
- Test: `apps/api/src/capabilities/ask/routes.test.ts`

### Requirement: ASK-09 A member gets a cited answer end to end
`POST /ask` SHALL return 200 with the answer and its citations for a member of the workspace, and the call SHALL be read-only.

#### Scenario: ASK-09 a member asks and gets a cited answer
- **GIVEN** a note "Acme renewal due in March" and a fake model citing it
- **WHEN** a member posts "when is the Acme renewal?"
- **THEN** the answer is 200 `answered` with the note as citation and no row was written
- Test: `apps/api/src/capabilities/ask/routes.test.ts`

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
