Depends on: none
Touches: import
Story: US-1601
Feature: F-16
Implements #293

# CSV reader with column mapping and Pipedrive and HubSpot templates

## Why

US-1601 lets an owner bring a spreadsheet into mycrm. Before any dry run, write or undo can exist, the system needs a safe, pure way to read a CSV and say which column becomes which contact, company or deal field. This change delivers only that reading and mapping layer; it touches no database and no route.

## What changes

- New capability `import` in `apps/api/src/capabilities/import/`, pure functions with no I/O:
  - `parseCsv`: RFC 4180 reader (quotes, doubled quotes, embedded newlines, CRLF, BOM, comma or semicolon), at most 10 MB and 20,000 data rows. Returns a result, never throws.
  - `buildMapping`: turns a header plus a template or caller overrides into a `ColumnMapping` for one object (`contacts`, `companies`, `deals`), with custom fields as `custom.<key>` targets. Unknown columns are listed, never guessed.
  - `pipedriveTemplate`, `hubspotTemplate`, `detectTemplate`: built-in header maps for the documented Pipedrive and HubSpot exports and a best-match picker.
  - `mapRows`: applies a mapping to parsed rows and returns `MappedRow` values plus `RowError` entries (row number, column index, code), never thrown.
- No new library: the reader is hand-written (about 80 lines); see `design.md`.

## Out of scope

Database writes, HTTP routes, the web UI, dry run, undo, duplicate matching against existing records, creating custom field definitions, validating custom values against their type, file upload, and the read-only HubSpot sync (US-1602).
