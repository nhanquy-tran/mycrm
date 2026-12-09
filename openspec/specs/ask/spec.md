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
