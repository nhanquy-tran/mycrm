## Decisions

- **API client.** `createCustomisationApi` follows the views client (`credentials: "same-origin"`, JSON, result `ok | not_found | error`). It uses the shared field and value types of #184; the builder reads #184's route code for the exact JSON. Messages: 400 "Check the fields and try again.", 403 "Your role can't change fields.", 409 `duplicate` "A field with this key already exists.", 409 `limit_reached` "This object already has 50 fields.", 503 "mycrm is unavailable right now. Please try again shortly.", otherwise generic. A thrown fetch is the generic error. Messages never include response text.
- **Settings page.** Admin only: other roles see "Only admins can manage fields." with no API call. Tabs for Contacts, Companies, Deals list that object's fields (label, key, type, choices; "No fields yet." when empty). Add form: label, key (defaults from the label: lower-case, spaces to `_`, until edited), type, and for `choice` a comma-separated choices input (trimmed, empties dropped). Success clears the form and lists the field; failure shows the message and keeps the input. Delete opens a confirmation naming the field and saying its values on every record are deleted; the confirm button is disabled until the typed text equals the key; success removes the row, failure keeps it and shows the message.
- **Record panel.** `CustomFieldsPanel` takes `object`, `recordId`, `canWrite` and the client; one read returns the object's fields with the record's values. Each shows label and value (`—` if none). Members get Edit per field with an input by type (text, number, date, select of choices) and Save, Clear, Cancel. Save sends the trimmed value, Clear sends `null`; success shows the answer's value, failure shows the message and keeps the input open. A blank text is refused in the page ("Enter a value or use Clear.") with nothing sent. Viewers see no Edit/Clear (the server still enforces roles).
- **Panel states.** Loading shows "Loading…"; a failed read shows an alert and Retry and no values, and never hides the rest of the record page; a 404 shows nothing. No fields: nothing for members, an "Add fields" link to `/settings/fields` for admins.
- **Mounting.** The three detail components render the panel below their `<dl>`; the three page components take a customisation prop supplied by the root component; existing page tests pass a stub.
- **Text only.** Labels and values are rendered as React text, never HTML.

## Wiring

- Forms: add-field form calls the create route (success lists the field, failure shows the message); delete confirmation calls the delete route with the typed key (success removes the row, failure shows the message); the panel's value form calls the set-value route (success shows the new value, failure shows the message and keeps the form).
- Navigation: `/settings/fields` is reached from the "Fields" header link (admins) and the panel's "Add fields" link; the panel appears on `/contacts/:id`, `/companies/:id` and `/deals/:id`. Other roles at `/settings/fields` get the denial text.

## Styling

Existing classes in `apps/web/src/styles.css` (`page`, `table`, `button`, `secondary`, `alert`, `muted`); no new stylesheet.

## Access

- Read: through #184's routes (viewer and up); RLS enforces it on the server.
- Write: definition writes need admin, value writes member; the server answers 403, shown as the role message.
- Filter: every call names the object or record; the page holds no other record's data.
- Volume: at most 50 fields per object; no pagination.
- Access columns: none; the page never sends a workspace or user id.

## Failure modes

Every call has a failure message and leaves the screen's data as it was; a failed save never shows the new value. A failed panel read shows no value and hides no other part of the page.

## ADR impact

None. No new stored data, no model call.
