## Purpose

Entity resolution turns the addresses, domains and signatures found in mail into the right person and company records, creating each once, and proposes merges for contacts that look alike so a member decides in one click.

## ADDED Requirements

### Requirement: ENT-50 The page lists pending suggestions with reason and score
The merge suggestions page SHALL list the workspace's pending suggestions, each with both contacts, the reason in words, the match score and which contact is kept, SHALL page with "Load more", and MUST show an alert with Retry when the first load fails and keep the loaded rows when a later load fails.

#### Scenario: ENT-50 suggestions show contacts, reason, score and the kept contact
- **GIVEN** the API returns two pending suggestions (`same_email` 95 and `same_phone` 60, the second with a null last name and null email) and a `next` cursor
- **WHEN** the page opens and the member clicks "Load more"
- **THEN** each row shows both contacts, "Same email" with "Match score: 95", the kept contact marked, no text "null", the second request carries the cursor, and an empty list shows "No merge suggestions."
- Test file: `apps/web/src/MergeSuggestionsPage.test.tsx`

#### Scenario: ENT-50 a failed load shows an alert and a failed load-more keeps the rows
- **GIVEN** the first list call fails, then succeeds on retry, and a later "Load more" call fails
- **WHEN** the member clicks Retry and then "Load more"
- **THEN** the first failure shows an alert with Retry, the retry shows the rows, and the failed load-more shows an alert with the rows still listed
- Test file: `apps/web/src/MergeSuggestionsPage.test.tsx`

### Requirement: ENT-51 A scan can be started from the page
The page SHALL offer "Scan for duplicates" to members, post the scan, report how many suggestions were created and reload the list, and MUST show the failure message and leave the list unchanged when the scan fails.

#### Scenario: ENT-51 scan reports the count and reloads, and a failed scan changes nothing
- **GIVEN** a scan that answers `created` 2 and later one that answers 503
- **WHEN** the member clicks "Scan for duplicates" twice
- **THEN** the first shows "Found 2 new suggestions." and the list is fetched again, the second shows "mycrm is unavailable right now. Please try again shortly." and the list is unchanged, and the button is disabled while a scan runs
- Test file: `apps/web/src/MergeSuggestionsPage.test.tsx`

### Requirement: ENT-52 Accept and reject are one click and name the result
Each row SHALL have a "Merge into {kept name}" button and a "Not the same person" button; a click SHALL call accept or reject once, remove the row on success and say what happened, and both of the row's buttons MUST be disabled while its request runs.

#### Scenario: ENT-52 merge removes the row and reject removes the row
- **GIVEN** two pending suggestions
- **WHEN** the member clicks "Merge into Ana Lopez" on the first and "Not the same person" on the second
- **THEN** accept was called once for the first id and reject once for the second, both rows are gone without a list refetch, the page says "Merged into Ana Lopez." and "Suggestion rejected.", and a row's buttons are disabled while its call is pending
- Test file: `apps/web/src/MergeSuggestionsPage.test.tsx`

### Requirement: ENT-53 Conflicts and failures keep the row and say why
A 409 `merge_conflict` SHALL show a retry message and keep the row with its buttons enabled; a 404 or 409 `already_decided` SHALL remove the row with an "already decided" message; any other failure MUST show its message and keep the row, and no failure removes a row except those two.

#### Scenario: ENT-53 merge_conflict keeps the row and a retry succeeds
- **GIVEN** accept answers 409 `{"error":"merge_conflict"}` and then 200
- **WHEN** the member clicks "Merge into Ana Lopez" twice
- **THEN** the first shows "This contact just received new mail. Try again." with the row and enabled buttons still there, and the second removes the row
- Test file: `apps/web/src/MergeSuggestionsPage.test.tsx`

#### Scenario: ENT-53 already decided, forbidden and unavailable are handled per row
- **GIVEN** three rows whose accept answers 404, 403 and 503
- **WHEN** the member clicks merge on each
- **THEN** the first row is removed with "Someone already decided this suggestion.", the second shows "Your role can't merge contacts." and stays, the third shows the unavailable message and stays
- Test file: `apps/web/src/MergeSuggestionsPage.test.tsx`

### Requirement: ENT-54 Viewers can read but not decide
For a viewer the page SHALL show the list and reasons without the scan, merge and reject buttons.

#### Scenario: ENT-54 a viewer sees suggestions without controls
- **GIVEN** a viewer and one pending suggestion
- **WHEN** the page opens
- **THEN** the suggestion is listed and there is no "Scan for duplicates", merge or reject button
- Test file: `apps/web/src/MergeSuggestionsPage.test.tsx`

### Requirement: ENT-55 The page is wired into the shell
`Root` SHALL mount the page at `/merge-suggestions` and the header SHALL link to it, and the API client MUST map every response to a result without throwing.

#### Scenario: ENT-55 the route and header link reach the page
- **GIVEN** a signed-in member
- **WHEN** the app opens `/merge-suggestions`
- **THEN** the merge suggestions page renders inside the shell and the header has a "Merge suggestions" link to `/merge-suggestions`
- Test file: `apps/web/src/Root.test.tsx`

#### Scenario: ENT-55 the client maps statuses and a network failure to results
- **GIVEN** a fetch that answers 200, 204, 404, 409 `merge_conflict`, 409 `already_decided`, 403, 503, an unparseable 409 body, and one that rejects
- **WHEN** each list, scan, accept and reject call runs
- **THEN** each returns `ok`, `gone`, `conflict` or `error` with a message, and none throws
- Test file: `apps/web/src/api.test.ts`
