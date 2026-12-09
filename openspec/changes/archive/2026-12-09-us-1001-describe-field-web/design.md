## Decisions

- **Client.** `describeField(sentence)` posts `{ sentence }` (already trimmed) to `/api/customisation/fields/describe` with the same fetch settings as the other calls of `createCustomisationApi`. Result `ok { id, summary }` on 201, else `error` with a plain message; a thrown fetch or an unreadable body is the generic error. Messages never include response text.
- **Messages.** 400 "Enter a sentence of 1 to 500 characters.", 401 and 403 "Only admins can describe fields.", 409 `duplicate` "A field with this key already exists.", 409 `limit_reached` "This object already has 50 fields.", 422 "We couldn't turn that into a field. Try describing it differently.", 503 "mycrm is unavailable right now. Please try again shortly.", any other status the generic message.
- **Form.** Shown only when the page already shows the admin view (other roles keep the denial text of CUS-11 and make no call). `maxLength` 500 on the box; the sentence is trimmed before the check; blank after trim is refused in the page ("Enter a sentence first.") with nothing sent. The button is disabled while a request is pending, so a double click sends one request.
- **After success.** Show "Proposed: <summary>. Waiting for approval in the inbox." with a link to `/inbox`, and clear the box. The page's field list is not reloaded (nothing was created). The summary is rendered as React text, never HTML.
- **After failure.** The message shows in an `.alert`; the text stays. Typing again clears the old message.

## Wiring

Forms: the describe form calls `describeField`; success shows the summary and the inbox link and clears the box; failure shows the message and keeps the text.
Navigation: no new page; the form sits above the add-field form on `/settings/fields`, already reached from the admin "Fields" header link; the success link goes to `/inbox` (#170).

## Styling

Existing classes in `apps/web/src/styles.css` (`page`, `button`, `alert`, `muted`); no new stylesheet.

## Access

- Read: none.
- Write: one POST; the server (#186) requires admin and writes the proposal.
- Filter: none; the page sends no workspace or user id.
- Volume: none; no list read.
- Access columns: none.

## Failure modes

Every answer has a message; a failure never shows a proposal and never clears the text. The sentence is not logged or stored by the page.

## ADR impact

None. No new stored data and no model call from the browser; ADR-0004/0005 are met by #186.
