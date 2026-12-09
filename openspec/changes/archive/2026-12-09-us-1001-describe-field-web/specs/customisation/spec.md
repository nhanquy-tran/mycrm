## Purpose

No-code custom fields on contacts, companies and deals: definitions an admin manages and values members set. This change lets an admin describe a field in a sentence on the settings page.

## ADDED Requirements

### Requirement: CUS-40 The web client posts the sentence and maps failures
`describeField` SHALL post `{ sentence }` to `/api/customisation/fields/describe`, return the `id` and `summary` on 201, and MUST turn each failing status and a thrown fetch into an `error` with its own plain message that contains no response text.

#### Scenario: CUS-40 success and each failure
- **GIVEN** a stubbed fetch
- **WHEN** `describeField` runs with a 201 and with 400, 403, 409 `duplicate`, 409 `limit_reached`, 422, 503 and a thrown fetch
- **THEN** the 201 returns the summary, the request body is `{ sentence }`, and each failure returns an `error` with a distinct message that contains no response text
- Test: `apps/web/src/customisationApi.test.ts`

### Requirement: CUS-41 Only admins see the describe form
The describe form MUST show only to admins, and a member or viewer MUST see no form and cause no describe call.

#### Scenario: CUS-41 the form by role
- **GIVEN** a stub API that counts calls
- **WHEN** the fields settings page renders as admin, member and viewer
- **THEN** the admin sees the text box and button; the member and viewer see only the denial text, no form, and no describe call
- Test: `apps/web/src/FieldsSettingsPage.test.tsx`

### Requirement: CUS-42 The sentence is checked before it is sent
The text box SHALL accept at most 500 characters, trim the sentence, and refuse a blank one in the page with nothing sent; the button MUST be disabled while a request is pending.

#### Scenario: CUS-42 blank, trimmed and double click
- **GIVEN** an admin on the page and a stub whose describe call stays pending
- **WHEN** they press the button with only spaces, then type "  track renewal date on deals  " and double-click the button
- **THEN** the blank press shows "Enter a sentence first." and sends nothing, exactly one request is sent with the trimmed sentence, the box has `maxLength` 500, and the button is disabled until the call ends
- Test: `apps/web/src/FieldsSettingsPage.test.tsx`

### Requirement: CUS-43 A pending proposal is shown with a link to the inbox
On success the page SHALL show the proposal's summary as text with a link to `/inbox`, state that it waits for approval, and clear the box, without reloading the field list.

#### Scenario: CUS-43 success shows the proposal
- **GIVEN** an admin and a stub answering 201 with a summary that contains the text `<b>`
- **WHEN** they submit a sentence
- **THEN** the summary appears as plain text (no markup rendered), a link to `/inbox` is shown, the box is empty, and the list call count is unchanged
- Test: `apps/web/src/FieldsSettingsPage.test.tsx`

### Requirement: CUS-44 A failed request shows a message and keeps the text
On a 422, 403 or 503 (and any other failure) the page MUST show the plain message in an alert, keep the typed sentence, show no proposal, and clear the old message when the admin types again.

#### Scenario: CUS-44 422, 403 and 503 keep the text
- **GIVEN** an admin who typed a sentence and a stub answering 422, then 403, then 503
- **WHEN** they submit three times, then type one more character
- **THEN** each submit shows its own message, the box still holds the sentence, no proposal or inbox link is shown, and typing removes the message
- Test: `apps/web/src/FieldsSettingsPage.test.tsx`
