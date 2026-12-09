## ADDED Requirements

### Requirement: MTG-49 A member uploads a transcript from the meetings page
`/meetings` SHALL show an upload form to members only and post the chosen file to `POST /api/transcripts`, with `dealId` from the query when present; on success it MUST navigate to `/meetings/:id`, and every failure MUST show a message and keep the form.

#### Scenario: MTG-49 upload succeeds and opens the meeting
- **GIVEN** a member on `/meetings?dealId=D` and an API answering 201 with an id
- **WHEN** the member chooses a file and submits
- **THEN** the request carries the file and `dealId=D`, and the page navigates to `/meetings/<id>`

#### Scenario: MTG-49 upload failures keep the form
- **GIVEN** a member and an API answering 400 `unsupported_format`, then 413, then 503
- **WHEN** each upload is submitted
- **THEN** the page shows "That file could not be read", "The file is over 5 MB" and "Upload failed. Try again." in turn, and the form stays; a viewer sees no form

- Test: `apps/web/src/MeetingPage.test.tsx`

### Requirement: MTG-50 The meetings list links to each transcript
`/meetings` SHALL list the workspace's transcripts (filtered by `dealId` when given) with title and date, each linking to `/meetings/:id`, and load more with the cursor.

#### Scenario: MTG-50 list shows rows and an empty state
- **GIVEN** an API with two transcripts, and another with none
- **WHEN** `/meetings` is shown for each
- **THEN** two rows link to their `/meetings/:id`, and the empty one shows "No meetings yet"

- Test: `apps/web/src/MeetingPage.test.tsx`

### Requirement: MTG-51 The meeting page shows summary points and the transcript
`/meetings/:id` SHALL show the title, the summary points and every segment with speaker, `m:ss` time and text, rendered as plain text.

#### Scenario: MTG-51 points and segments are shown as text
- **GIVEN** a transcript whose segment text contains `<b>x</b>` and a summary with two points
- **WHEN** the page loads
- **THEN** both points and all segments are shown, the markup appears as literal text, and a segment at 125 seconds shows `2:05`

- Test: `apps/web/src/MeetingPage.test.tsx`

### Requirement: MTG-52 Clicking a point jumps to its minute and highlights its sources
A summary point SHALL be a button that scrolls the cited segment with the smallest start time into view, gives every cited segment the class `cited`, and sets `aria-pressed` on the point; choosing another point moves the highlight.

#### Scenario: MTG-52 a click scrolls and highlights cited segments
- **GIVEN** a point citing start times 60 and 300 among five segments
- **WHEN** the member clicks the point
- **THEN** the segment at 60 is scrolled into view, the segments at 60 and 300 have class `cited` and no others do, and the point has `aria-pressed="true"`

#### Scenario: MTG-52 a second click moves the highlight and unmatched cites are ignored
- **GIVEN** a highlighted point and a second point citing 120 and 9999 (no such segment)
- **WHEN** the second point is clicked
- **THEN** only the segment at 120 is `cited` and the first point is no longer pressed

- Test: `apps/web/src/MeetingPage.test.tsx`

### Requirement: MTG-53 Summary states are shown and members can summarise
The page SHALL show "Not summarised yet" for a 404 summary, "Summary in progress" for `claimed`, "Summary unavailable" for `held` and "No supported points" for `done` with no points; members SHALL have a Summarise button calling `POST /api/transcripts/:id/summary`, viewers none, and a 409 MUST show "Already being summarised".

#### Scenario: MTG-53 each state has its message
- **GIVEN** summary answers 404, `claimed`, `held`, and `done` with `points: []`
- **WHEN** the page loads for each
- **THEN** the four messages above are shown, and no reason code appears

#### Scenario: MTG-53 member summarises and viewer cannot
- **GIVEN** a transcript with no summary, a member, then a viewer
- **WHEN** the member clicks Summarise and the POST answers 200 with points, and later the POST answers 409
- **THEN** the points replace the message, the 409 shows "Already being summarised" and keeps the points, and a viewer sees no Summarise button

- Test: `apps/web/src/MeetingPage.test.tsx`

### Requirement: MTG-54 Load failures have an answer and fail closed
A failed call SHALL show an alert with Retry, 401 MUST navigate to `/sign-in`, a 404 transcript MUST show "Meeting not found", and when segments fail to load the point buttons MUST be disabled.

#### Scenario: MTG-54 failures
- **GIVEN** APIs answering 401, 404 for the transcript, 503 for the transcript, and 503 for segments only
- **WHEN** the page loads for each
- **THEN** it navigates to `/sign-in`, shows "Meeting not found", shows an alert with Retry that reloads on click, and shows the points with disabled buttons

- Test: `apps/web/src/MeetingPage.test.tsx`

### Requirement: MTG-55 The page logs no transcript text
The page MUST NOT write transcript text, quotes or points to the console.

#### Scenario: MTG-55 a failing load logs nothing
- **GIVEN** a transcript with a marker phrase and a failing summary call, with console methods spied
- **WHEN** the page loads and a point is clicked
- **THEN** no console call contains the marker phrase

- Test: `apps/web/src/MeetingPage.test.tsx`

### Requirement: MTG-56 The meetings pages are reachable
`Root` SHALL route `/meetings` and `/meetings/:id` inside the shell, the header SHALL link "Meetings", and the deal page SHALL link to `/meetings?dealId=<id>`.

#### Scenario: MTG-56 routes and links
- **GIVEN** the app at `/meetings`, at `/meetings/<id>`, and a deal page
- **WHEN** each is rendered
- **THEN** the shell shows the meetings list, then the meeting page, the header has a "Meetings" link to `/meetings`, and the deal page has a link to `/meetings?dealId=<id>`

- Test: `apps/web/src/Root.test.tsx`
