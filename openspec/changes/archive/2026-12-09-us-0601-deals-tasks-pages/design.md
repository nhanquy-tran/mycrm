# Design: deals and tasks pages

Builds on #59 (`createRecordsApi`, the ok/error result, page-per-entity path routing, list "Load more") and #58 (`/records/deals`, `/records/tasks`, `/records/pipeline-stages`, their views, the `{ deals, next }` list shapes, 400 `link_not_found`/`invalid_link`, 404, 409, 503).

- **Same page pattern as #59.** The path keys the view; a non-uuid id shows "Deal not found." without a request; a 404 detail is a not-found state; lists fetch once, append on "Load more", and a failed first load shows an alert with Retry while a failed load-more keeps the rows.
- **Deal form:** `name` (required), `amount` (text, sent as typed, `""` sent as null), and optional stage, company and contact selects filled from the first page (limit 100) of stages, companies and contacts. Create navigates to the new detail; edit prefills and returns to it. A 400 shows the API's message and keeps the inputs; the client never validates.
- **Stage name in rows** comes from the stages list loaded with the page; a deal whose stage is null or not in the loaded stages shows "No stage".
- **Task form:** `title` (required), optional `dueAt` (datetime-local converted to an ISO string with offset; empty sends null) and exactly one link: a kind select (Deal, Contact, Company) plus a target select. Create sends the one link key. Edit sends link keys only when the member changed kind or target, as one non-null key, so the API moves the link (REC-23 of #58); otherwise none.
- **Done toggle** PATCHes only `completedAt` (current time, or null to reopen) and updates the row from the response; a failure shows an inline alert and leaves the row unchanged.
- **Empty fields:** null amount, due time or links render as an empty cell, never "null" or "Invalid Date".
- **Roles:** gating is convenience; viewers get lists and detail but no create, edit or done controls.
- Styling reuses `.page`, `.table`, `.button`, `.alert`, `.muted`, `.filters`; no new CSS. Follows ADR-0001 and ADR-0008.

## Wiring

- Forms: the deal form and task form call the `createRecordsApi` create and update methods; success navigates (deal: its detail; task: the list), failure shows the message and keeps the inputs. The done toggle calls the task update.
- Navigation: `Root` mounts `DealsPage` at `/deals`, `/deals/new`, `/deals/:id`, `/deals/:id/edit` and `TasksPage` at `/tasks`, `/tasks/new`, `/tasks/:id/edit`; the header links "Deals" and "Tasks" reach the lists; lists link to new and edit, the deal detail links to edit.

## Access

- Read: every signed-in role via the #58 GET routes; the API limits rows to the session's workspace.
- Write: members and admins via the #58 create/update routes; viewers are refused by the API.
- Filter: no workspace id is sent; the session workspace applies in the API.
- Volume: lists page at the API limit and grow only through "Load more"; select sources read one page of 100, a stated limit of this change.
- Access columns: none in the web.
