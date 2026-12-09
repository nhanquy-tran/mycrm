# Tasks

## 1. Tests first (each test title starts with its requirement ID)

- [ ] 1.1 `apps/web/src/ContactsPage.test.tsx`: REC-10 (list, empty state, load more and a failed load more, initial error), REC-11 (create success, a rejected create, edit), REC-12 (detail and not found) — render `Root` at the contacts paths with a fake records client.
- [ ] 1.2 `apps/web/src/CompaniesPage.test.tsx`: REC-13 (list, create, duplicate-name conflict, edit) — render `Root` at the companies paths with a fake records client.
- [ ] 1.3 `apps/web/src/api.test.ts`: the records client list/get/create/update calls for contacts and companies map 200, 201, 400, 404, 409 and 503 to ok or error and never throw.
- [ ] 1.4 `apps/web/src/Root.test.tsx`: REC-14 (header links and routes; a viewer sees no create or edit controls).

## 2. Web

- [ ] 2.1 `apps/web/src/api.ts`: `createRecordsApi` with typed calls to `/records/contacts` and `/records/companies` (list with cursor, get by id, create, update), reusing the ok/error result shape and `credentials: "same-origin"`.
- [ ] 2.2 `apps/web/src/ContactsPage.tsx` and `apps/web/src/CompaniesPage.tsx`: list, detail, create and edit views keyed off the path, role-gated controls, load-more and error states (design decisions).
- [ ] 2.3 `apps/web/src/Root.tsx`: mount the two pages at the eight paths inside the shell; `apps/web/src/WorkspaceHeader.tsx`: add the "Contacts" and "Companies" links for every role.

## 3. Finish

- [ ] 3.1 Run `npm run check` and fix all failures.
