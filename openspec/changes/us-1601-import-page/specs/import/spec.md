## ADDED Requirements

### Requirement: IMP-47 The import client turns every answer into a result
`createImportApi` SHALL call `POST /api/import/dry-run`, `POST /api/import/batches/:id/apply` and `POST /api/import/batches/:id/undo` with the session cookie, return `{ kind: "ok", value }` for 201, 200 and 200 respectively and `{ kind: "error", code, message }` otherwise, MUST NOT throw on a network failure or a body of the wrong shape, and MUST NOT put the response body text into a message.

#### Scenario: IMP-47 ok, each error status, a network failure and a malformed body
- **GIVEN** a fake fetch
- **WHEN** each call gets a valid body, 400 `invalid_mapping`, 413, 403, 404 `expired`, 409 `undo_expired`, 503, a rejected fetch and a 200 with `{}`
- **THEN** the first is `ok` with the parsed value, every other is an `error` with the server's code (or `network` or `malformed`) and a fixed message that does not contain the body text, and nothing throws
- Test: `apps/web/src/importApi.test.ts`

### Requirement: IMP-48 The page is for members and admins and is reachable from the nav
`/settings/import` SHALL render `ImportPage` inside the shell, and `WorkspaceHeader` SHALL show an "Import" link to it for members and admins only; a viewer who opens the path MUST see "Importing is for members and admins" and no request MUST be made.

#### Scenario: IMP-48 link and page by role
- **GIVEN** a viewer, a member and an admin
- **WHEN** the header is rendered for each and `Root` is rendered at `/settings/import` for each
- **THEN** only the member and the admin have the "Import" link, the member and admin see the file chooser, the viewer sees the refusal text and the fake API got no call
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-49 A file is checked in the browser before it is sent
`ImportPage` SHALL refuse a file over 10,485,760 bytes before reading it and a file that is not valid UTF-8, with a message each, SHALL make no request for either, and SHALL keep the CSV text in component state only.

#### Scenario: IMP-49 too large and not UTF-8
- **GIVEN** a file of 10,485,761 bytes, a file with bytes `61 2c 62 0a ff fe` and a small valid file
- **WHEN** each is chosen
- **THEN** the first shows the size message without being read, the second the encoding message, the third enables "Preview import", and no dry-run call was made for the first two
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-50 A template or a custom mapping decides what is sent
`ImportPage` SHALL offer the objects contacts, companies and deals and the templates Pipedrive, HubSpot and Custom mapping; a template SHALL send `template` and no `overrides`; Custom mapping SHALL list each header cell from `readCsvHeader` with a target select and SHALL send `overrides` keyed by column index and no `template`, with unmapped columns left out; if the header cannot be read it MUST say so and not send.

#### Scenario: IMP-50 HubSpot template, then a custom mapping with a custom field
- **GIVEN** a CSV with header `Full Name,Mail,Colour`, object contacts
- **WHEN** the person previews with HubSpot, then switches to Custom mapping, maps column 0 to `name`, column 1 to `email`, column 2 to the custom field `colour` and previews
- **THEN** the first request has `object: "contacts"`, `template: "hubspot"` and no `overrides`, the second has no `template` and `overrides` `{ "0": "name", "1": "email", "2": "custom.colour" }`, and an unreadable header (an open quote) shows a message and sends nothing
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-51 The preview shows counts, sample rows and the error codes
After a dry run `ImportPage` SHALL show the counts of rows, creates, updates and errors, the create and update sample rows as text, and each error row as its row number and code only, and SHALL offer "Apply import" only when creates plus updates is above zero.

#### Scenario: IMP-51 counts, samples, errors and an all-error file
- **GIVEN** a dry-run answer with counts `{ rows: 5, create: 2, update: 1, error: 2 }`, two create rows, one update row, two error rows `missing_required` (row 3) and `duplicate_in_file` (row 4), and a second answer with only error rows
- **WHEN** each is previewed
- **THEN** the first shows the four counts, the sample values, "Row 3: missing_required" and "Row 4: duplicate_in_file" and an enabled "Apply import"; a cell value containing `<b>x</b>` is shown as text; the second shows no "Apply import"
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-52 A refused or failed dry run says why and keeps the form
For each dry-run error the page SHALL show a specific message (`invalid_mapping`, `empty`, `malformed_csv`, `too_many_rows`, `invalid_encoding`, `too_large`, `not_admitted`, `unavailable`, network), SHALL keep the chosen file, object and mapping, and MUST NOT show a preview.

#### Scenario: IMP-52 invalid mapping and 503
- **GIVEN** a fake API answering `invalid_mapping`, then `unavailable`, then success
- **WHEN** the person previews three times without changing the form
- **THEN** the first two show different messages in an alert, no counts, the file name is still shown, and the third shows the preview
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-53 Apply runs once and shows the result
Pressing "Apply import" SHALL call apply for the previewed batch id once even if pressed twice, SHALL disable the button while the call runs, and on success SHALL replace the preview with the status and the `applied`, `skipped` and `failed` counts, saying that some rows were not applied when the status is `partial`.

#### Scenario: IMP-53 a double click applies once and a partial result is explained
- **GIVEN** a previewed batch and an apply call that resolves later with `committed` counts `{ applied: 2, skipped: 1, failed: 0 }`, and a second batch answering `partial` with `failed: 3`
- **WHEN** the person clicks "Apply import" twice quickly, then does the same on the second batch
- **THEN** apply was called once per batch with the batch id, the button was disabled while pending, the first result shows 2, 1 and 0, the second shows the partial notice with 3 failed, and the preview is gone
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-54 A failed apply is never shown as applied
On an apply error the page SHALL show the message for its code (`not_applicable`, `expired`, `forbidden`, `not_admitted`, `unavailable`, network), SHALL show no result counts and no undo button, and SHALL keep "Apply import" available only after `unavailable` or a network failure; after `not_applicable` or `expired` it SHALL offer "Start again".

#### Scenario: IMP-54 409, 404 expired and 503
- **GIVEN** apply answering 409 `not_applicable`, 404 `expired` and 503 `unavailable` on three previewed batches
- **WHEN** each is applied
- **THEN** each shows its own message and no counts or undo button; after the 409 and the 404 the apply button is gone and "Start again" is offered, after the 503 the apply button is enabled
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-55 An admin can undo an applied import after a confirmation
After a `committed` or `partial` result an admin SHALL see "Undo import"; pressing it SHALL open a confirmation that says records this import created and nobody touched are deleted, changed values are put back, and anything a person edited or linked is kept; only its confirm button SHALL call undo, and on success the page SHALL show the `deleted`, `restored`, `kept` and `missing` counts and each kept item with its reason, and remove the button. A member MUST NOT see the button.

#### Scenario: IMP-55 confirm, cancel, counts and the member view
- **GIVEN** an applied batch and an undo answer with counts `{ deleted: 2, restored: 1, kept: 1, missing: 0 }` and one kept item with reason `edited`
- **WHEN** an admin presses "Undo import", cancels, presses it again and confirms; and a member views the same result
- **THEN** cancel made no call, confirm made one call with the batch id, the counts and "edited" are shown and the undo button is gone, and the member has no "Undo import"
- Test: `apps/web/src/ImportPage.test.tsx`

### Requirement: IMP-56 Undo that the server refuses ends the offer, a failure keeps it
For `undo_expired`, `already_undone` and `not_applicable` the page SHALL show a message and remove the undo button; for `unavailable`, `forbidden` and a network failure it SHALL show a message and keep the button, and it MUST NOT show undo counts for any error.

#### Scenario: IMP-56 expired window, already undone and a 503
- **GIVEN** undo answering 409 `undo_expired`, 409 `already_undone` and 503 `unavailable`
- **WHEN** an admin confirms the undo on three applied results
- **THEN** the first two show their messages and no button, the third shows its message and keeps "Undo import", and none shows undo counts
- Test: `apps/web/src/ImportPage.test.tsx`
