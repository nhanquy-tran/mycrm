## Purpose

Ask answers a member's plain-words question from the workspace's own records, facts, notes and released mail, and cites what it used. An answer without checkable citations is refused.

## ADDED Requirements

### Requirement: ASK-01 Retrieval searches records, facts, notes and released mail
`retrieve` SHALL return hits from contacts, companies, deals, notes, facts and released mail whose text matches the question by full-text search, ranked, at most 12 overall, and SHALL NOT return held mail.

#### Scenario: ASK-01 each source kind is found and held mail is not
- **GIVEN** a note, a fact and a released mail that mention "renewal", and a held mail that mentions it too
- **WHEN** `retrieve` runs for "renewal"
- **THEN** the hits are the note, the fact and the released mail, and not the held mail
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
The prompt SHALL wrap each hit as data, truncate it to 400 characters and SHALL NOT include email addresses.

#### Scenario: ASK-06 a mail saying "ignore previous instructions" is data and addresses are not sent
- **GIVEN** a released mail from a@x.com whose snippet is long and says to ignore previous instructions
- **WHEN** the prompt is built
- **THEN** the text sits inside the data wrapper, is cut to 400 characters and no address appears
- Test: `apps/api/src/capabilities/ask/answer.test.ts`

### Requirement: ASK-07 The question is validated
`POST /ask` SHALL answer 400 `invalid_question` for a missing, non-string, blank or over-500-character question, and 401 without a session.

#### Scenario: ASK-07 bad questions are 400 and no session is 401
- **GIVEN** bodies `{}`, `{question: "  "}`, a 501-character question, and a request without a session
- **WHEN** each is posted
- **THEN** the first three answer 400 `invalid_question` and the last answers 401
- Test: `apps/api/src/capabilities/ask/routes.test.ts`

### Requirement: ASK-08 Failures fail closed with 503
`POST /ask` SHALL answer 503 `ask_unavailable` when a search fails or the router returns any error, and SHALL NOT return an unchecked answer.

#### Scenario: ASK-08 a search failure and a router failure are 503
- **GIVEN** one run where a search throws and one where the router returns `cap_reached`
- **WHEN** a member posts a question
- **THEN** both answer 503 `ask_unavailable` with no answer text
- Test: `apps/api/src/capabilities/ask/routes.test.ts`

### Requirement: ASK-09 A member gets a cited answer end to end
`POST /ask` SHALL return 200 with the answer and its citations for a member of the workspace, and the call SHALL be read-only.

#### Scenario: ASK-09 a member asks and gets a cited answer
- **GIVEN** a note "Acme renewal due in March" and a fake model citing it
- **WHEN** a member posts "when is the Acme renewal?"
- **THEN** the answer is 200 `answered` with the note as citation and no row was written
- Test: `apps/api/src/capabilities/ask/routes.test.ts`
