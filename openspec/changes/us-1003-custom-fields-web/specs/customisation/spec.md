## Purpose

No-code custom fields on contacts, companies and deals: definitions an admin manages and values members set. This change adds the web screens.

## ADDED Requirements

### Requirement: CUS-10 The web client calls the customisation routes and maps failures
`createCustomisationApi` SHALL call `/api/customisation` for list, create, delete, read-values and set-value, and MUST turn a 404 into `not_found`, any other failing status into an `error` with a plain message, and a thrown fetch into the generic error message.

#### Scenario: CUS-10 each call and each failure
- **GIVEN** a stubbed fetch
- **WHEN** each of the five calls runs with a success, and with 400, 403, 404, 409 `duplicate`, 409 `limit_reached`, 503 and a thrown fetch
- **THEN** each success returns the parsed value, 404 returns `not_found`, and each other failure returns an `error` with its own message that contains no response text
- Test: `apps/web/src/customisationApi.test.ts`

### Requirement: CUS-11 Only admins see the fields settings page
`FieldsSettingsPage` MUST show "Only admins can manage fields." and make no API call for a member or viewer, and the header MUST show the "Fields" link only to admins.

#### Scenario: CUS-11 the page and the link by role
- **GIVEN** a stub API that counts calls
- **WHEN** the page and the header render as admin, member and viewer
- **THEN** the admin sees the fields and the link; the member and viewer see the denial text, make no call and see no link
- Test: `apps/web/src/FieldsSettingsPage.test.tsx`

### Requirement: CUS-12 The settings page lists an object's fields and shows load failures
The page SHALL list the selected object's fields with label, key, type and choices, show "No fields yet." when there are none, and on a failed load show an alert with a Retry button.

#### Scenario: CUS-12 list, switch object, empty and failed load
- **GIVEN** an admin and a stub with two contact fields, no company fields, and a deals read that fails once
- **WHEN** the page opens, the Companies and Deals tabs are chosen, and Retry is pressed
- **THEN** contacts show both fields, companies show "No fields yet.", deals show an alert and Retry, and Retry shows the deals list
- Test: `apps/web/src/FieldsSettingsPage.test.tsx`

### Requirement: CUS-13 An admin adds a field
The add form SHALL send the label, key, type and, for `choice`, the trimmed non-empty choices, defaulting the key from the label; success lists the field and clears the form; failure shows the message and keeps the input, including the messages for a duplicate key and the 50-field cap.

#### Scenario: CUS-13 add succeeds, and duplicate and cap failures keep the input
- **GIVEN** an admin on the Contacts tab
- **WHEN** they type the label "Renewal date" (the key shows `renewal_date`), choose `date` and save; add a `choice` field with choices " basic, pro ,"; then save once with the stub answering `duplicate` and once `limit_reached`
- **THEN** the first two sends carry the expected bodies (choices `["basic","pro"]`) and the fields are listed with an empty form; the last two show their messages with the typed input still in the form
- Test: `apps/web/src/FieldsSettingsPage.test.tsx`

### Requirement: CUS-14 Deleting a field names what is lost and needs the key typed
The delete action SHALL open a confirmation that names the field and says its values on every record are deleted; the confirm button MUST stay disabled until the typed text equals the key; success removes the row, failure keeps it and shows the message.

#### Scenario: CUS-14 delete confirmation, success and failure
- **GIVEN** an admin and fields `tier` and `size`
- **WHEN** they open delete on `tier`, type `tie` and then `tier`, confirm with a stub that fails, confirm again with a stub that succeeds, and cancel a delete of `size`
- **THEN** the confirmation names `tier` and the loss of its values, the button is disabled for `tie`, the failure keeps the row and shows the message, the success sends `confirmKey` `tier` and removes the row, and cancel sends nothing
- Test: `apps/web/src/FieldsSettingsPage.test.tsx`

### Requirement: CUS-15 Record pages show the record's custom fields
`CustomFieldsPanel` SHALL appear on the contact, company and deal detail pages and show each field of that object with its value or `—`; a record with no fields shows nothing (an admin sees an "Add fields" link to `/settings/fields`); a failed read shows an alert and Retry without hiding the rest of the page.

#### Scenario: CUS-15 values, empty, link and failed read on the three pages
- **GIVEN** a contact, a company and a deal, and a stub with `seats` `12` and an unset `plan` for contacts, no fields for companies and a failing read for deals
- **WHEN** each detail page renders as a member, and the company page again as an admin
- **THEN** the contact shows `seats` `12` and `plan` `—`; the company shows no panel for the member and the "Add fields" link for the admin; the deal page shows its record details plus the panel alert and Retry
- Test: `apps/web/src/CustomFieldsPanel.test.tsx`

### Requirement: CUS-16 A member edits a value with an input that matches the type
The panel SHALL give a member an Edit action per field with a text, number, date or choice select input by type, send the trimmed value on Save and `null` on Clear, show the new value after success, and on failure show the message and keep the input open; a viewer MUST see no Edit or Clear.

#### Scenario: CUS-16 each type saves, clears, and a viewer cannot edit
- **GIVEN** a member and fields `notes` (text), `seats` (number), `renewal` (date) and `plan` (choice) on a contact, and a viewer on the same page
- **WHEN** the member saves ` Hello `, `20`, `2026-02-28` and `pro`, then clears `notes`
- **THEN** the sends are `"Hello"`, `"20"`, `"2026-02-28"`, `"pro"` and `null`, each field shows its new value or `—`, the inputs match the types, and the viewer sees no Edit or Clear
- Test: `apps/web/src/CustomFieldsPanel.test.tsx`

### Requirement: CUS-17 Blank values are caught in the page and server refusals are shown
A blank text value MUST be refused in the page with "Enter a value or use Clear." and send nothing; a server refusal (400, 403, 503) MUST show its message and leave the old value displayed.

#### Scenario: CUS-17 blank save and server refusals
- **GIVEN** a member editing `notes`, which holds `Hello`
- **WHEN** they save an empty text, then save `x` with the stub answering 400, 403 and 503 in turn
- **THEN** the first sends nothing and shows the page message, each later one shows its own message, the input stays open and `Hello` is still displayed
- Test: `apps/web/src/CustomFieldsPanel.test.tsx`

### Requirement: CUS-18 The settings page is routed and linked
`Root` SHALL render `FieldsSettingsPage` at `/settings/fields` inside the shell, pass one customisation client to it and to the three record pages, and the "Fields" header link SHALL point at it for admins.

#### Scenario: CUS-18 the route renders for an admin and refuses a member
- **GIVEN** `Root` with a stub session and a stub customisation client
- **WHEN** it loads `/settings/fields` as admin and as member, and `/contacts/<uuid>` as member
- **THEN** the admin sees the settings page, the member sees the denial text, and the contact page shows the panel from the same stub
- Test: `apps/web/src/Root.test.tsx`

### Requirement: CUS-19 Values are shown as text and a failed read shows no value
Values and labels SHALL be rendered as plain text, never as HTML, and a panel whose read fails MUST NOT show stale or guessed values.

#### Scenario: CUS-19 markup is shown literally and a failed re-read shows no value
- **GIVEN** a field value `<img src=x onerror=alert(1)>` and a label `<b>Tier</b>`
- **WHEN** the panel renders, then a Retry re-read fails
- **THEN** the value and label appear as literal text with no element created, and after the failed read no value is shown
- Test: `apps/web/src/CustomFieldsPanel.test.tsx`
