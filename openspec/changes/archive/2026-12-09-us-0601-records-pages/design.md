# Design: contacts and companies pages

Builds on #5 (the shell, path routing and the ok/error client pattern) and #57 (`/records/contacts`, `/records/companies`, `ContactView`, `CompanyView`, the list `next` cursor and REC-07's viewer/member roles).

- **Four views are one page per entity, keyed off the path.** `ContactsPage` reads `/contacts` (list), `/contacts/new` (create), `/contacts/:id` (detail), `/contacts/:id/edit` (edit); `CompaniesPage` mirrors it. A path whose id is not a uuid shows "Contact not found." or "Company not found." without a request.
- **Lists fetch once on mount and render in the API's order; "Load more" appends the page the `next` cursor names and hides when it is null.** A failed first load shows an alert with Retry and no rows; a failed load-more keeps the rows already shown and shows an inline alert.
- **Forms are inline, one per entity.** The contact form fields are `firstName` (required), `lastName`, `email`, `phone`, `title` and an optional company select filled from the companies list; the company form fields are `name` (required) and `domain`. Create POSTs and navigates to the returned row's detail; edit prefills from the fetched row, PATCHes and returns to the detail. A 400 or 409 shows the API's message and keeps the inputs; the client never invents validation.
- **`createRecordsApi` maps each endpoint to an ok/error result, never throws, and sends `credentials: "same-origin"`.** A 404 on a detail is a distinct not-found state, not a generic error; 409 on a duplicate company name shows the conflict and keeps the input.
- **Role gating is convenience only.** Viewers get the lists and details but no create or edit controls; the API's role check (REC-07) is the real gate. The header shows "Contacts" and "Companies" to every signed-in role.
- Styling reuses `.page`, `.table`, `.button`, `.alert`, `.muted` and `.filters` from the app stylesheet; no new CSS. Follows ADR-0001 and ADR-0008; no new ADR.

## Wiring

- Forms: the contact form and company form call the `createRecordsApi` create and update methods; on success the page navigates to the detail, on failure it shows the message and keeps the inputs.
- Navigation: `Root` mounts the two pages at the eight paths above inside the shell; the header links "Contacts" and "Companies" reach the two lists; the list links to `new` and each row, the detail links to `edit`, and save returns to the detail.

## Access

- Read: every signed-in role through the #57 GET routes; the API limits rows to the session's workspace.
- Write: members and admins through the #57 create and update routes; viewers are refused by the API (REC-07) and the pages hide the controls.
- Filter: the pages send no workspace id; the session's workspace is applied by the API.
- Volume: lists page at the API's limit and only grow through "Load more"; no client-side aggregate.
- Access columns: none in the web; the role is read from `/api/me` for display only.
