Depends on: #294, #295, #296
Touches: import, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx
Story: US-1601
Feature: F-16
Implements #297

# Import page: upload, map with templates, preview, apply and undo

## Why

The import API (dry run #294, apply #295, undo #296) has no screen. A first-time buyer needs one wizard to bring a spreadsheet in and to take it back out.

## What changes

- New page `/settings/import` (`ImportPage`): choose a CSV and what it holds (contacts, companies, deals), pick a template (Pipedrive, HubSpot or custom mapping), see the dry-run counts and sample rows, apply, then see the result with an undo button while undo is allowed.
- `createImportApi` in `importApi.ts`: the one fetch client for `POST /api/import/dry-run`, `POST /api/import/batches/:id/apply` and `.../undo`; every failure is a result, never a throw.
- `readCsvHeader`: reads the first record of the CSV text so custom mapping can list the columns.
- Nav link "Import" in `WorkspaceHeader` for members and admins; route in `Root`.

## Out of scope

HubSpot sync (#298), importing from a connection, resuming a `partial` batch, reloading a previewed batch by id after a page refresh, progress bars, editing rows in the preview, a history list of imports, any API or database change.
