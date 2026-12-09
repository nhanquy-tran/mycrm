# Notes: us-0601-records-pages

## Summary
- `createRecordsApi` (api.ts): list/get/create/update for contacts and companies; 404 maps to `not_found`, other non-ok statuses map to fixed per-status messages (API bodies carry only codes); never throws; `credentials: "same-origin"`.
- `ContactsPage` / `CompaniesPage`: list (load more, retry), detail, create and edit, keyed off the path; a non-uuid id shows "not found" without a request; viewers get no create or edit controls (a short notice on `/new` and `/:id/edit`).
- `Root` mounts both under the shell; `WorkspaceHeader` links "Contacts" and "Companies" for every role.
- Verified by `npm run check` (243 tests pass, including REC-10 to REC-14 and the records client test) and `npm run build`.

## Docs to update
- None.

## Test concerns
- None.
