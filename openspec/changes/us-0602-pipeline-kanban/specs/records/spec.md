## ADDED Requirements

### Requirement: REC-40 The pipeline board shows deals by stage
The web app SHALL provide a page at `/pipeline` with one column per pipeline stage in pipeline order and a "No stage" column, each deal appearing once as a card in the column of its stage, or in "No stage" when its stage is null or not loaded. A card SHALL show the deal's name, amount and company and link to the deal's detail page. Tests: `apps/web/src/PipelinePage.test.tsx`.

#### Scenario: REC-40 the board groups deals into stage columns
- **GIVEN** stages `New` and `Won`, a deal in each, a deal with a null stage and a deal with a null amount
- **WHEN** a member opens `/pipeline`
- **THEN** the columns read `New`, `Won`, `No stage` in that order, each deal is in its own column, the null amount shows an empty value and not "null", and each card links to `/deals/<id>`

#### Scenario: REC-40 a failed load shows an alert with Retry and load more keeps the cards
- **GIVEN** a records API whose first deals request fails once, and whose second page request fails after a first page of 100 deals
- **WHEN** the member opens the board, presses Retry, then presses Load more
- **THEN** the first failure shows an alert with Retry, Retry shows the board, and the failed load-more shows an alert while all 100 cards stay

### Requirement: REC-41 A member moves a deal between stages
Choosing a stage in a card's "Move to" select SHALL move the card to that column at once and send `PATCH /records/deals/:id` with only `stageId` (null for "No stage"). When the request fails the card MUST return to its previous column and an alert MUST name the deal. The select MUST be disabled while its request is in flight, and choosing the current stage MUST send nothing. Tests: `apps/web/src/PipelinePage.test.tsx`.

#### Scenario: REC-41 moving a card sends only the stage and keeps it in the new column
- **GIVEN** a deal in `New` and a member on the board
- **WHEN** the member chooses `Won` in the deal's "Move to" select
- **THEN** the card is in `Won`, exactly one PATCH to `/records/deals/<id>` was sent with body `{"stageId":"<won id>"}`, and the select was disabled until the response

#### Scenario: REC-41 moving a card to No stage sends a null stage
- **GIVEN** a deal in `New`
- **WHEN** the member chooses "No stage"
- **THEN** the PATCH body is `{"stageId":null}` and the card is in "No stage"

#### Scenario: REC-41 a failed move puts the card back and shows an alert
- **GIVEN** a deal in `New` and a records API answering the PATCH with 503, and in a second run with 400 `link_not_found`
- **WHEN** the member chooses `Won`
- **THEN** in both runs the card is back in `New`, an alert names the deal, and the select is enabled again

#### Scenario: REC-41 choosing the current stage sends nothing
- **GIVEN** a deal in `New`
- **WHEN** the member chooses `New` again
- **THEN** no request is sent and the card stays

### Requirement: REC-42 Viewers see the board but cannot move cards
The board SHALL be visible to every signed-in role, and the "Move to" select MUST NOT be shown to a viewer; the API refusal (REC-27) remains the enforcement. Tests: `apps/web/src/PipelinePage.test.tsx`.

#### Scenario: REC-42 a viewer sees cards without move controls
- **GIVEN** a signed-in viewer and a deal in `New`
- **WHEN** the viewer opens `/pipeline`
- **THEN** the card shows in `New` and no "Move to" select is present

### Requirement: REC-43 The records client moves a deal and the shell links the board
`createRecordsApi` SHALL provide `moveDeal(id, stageId)` that sends `PATCH /records/deals/:id` with only `stageId` and returns the ok/error result with a `DealView`. The header SHALL show a "Pipeline" link to `/pipeline` for every signed-in role. Tests: `apps/web/src/api.test.ts`, `apps/web/src/Root.test.tsx`.

#### Scenario: REC-43 moveDeal patches only the stage and maps failures
- **GIVEN** a stubbed fetch answering 200 with a deal, then 404, then a network error
- **WHEN** `moveDeal` is called three times
- **THEN** the first returns ok with the deal and its request body has only `stageId`, the second returns an error with status 404, and the third returns an error and does not throw

#### Scenario: REC-43 the header links to the pipeline board
- **GIVEN** a signed-in member and a signed-in viewer
- **WHEN** the shell renders for each
- **THEN** each header has a "Pipeline" link to `/pipeline` and the route renders the board
