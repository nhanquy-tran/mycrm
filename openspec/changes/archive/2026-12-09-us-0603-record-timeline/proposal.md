Depends on: #57, #58, #69
Touches: records, apps/api/src/capabilities/capture, apps/api/src/capabilities/records, apps/api/src/capabilities/audit, packages/shared/src/records.ts

# One timeline per record: mail, notes and changes

Story: US-0603 · Feature: F-06 · Requirement IDs: REC-60..69

## Why

A member wants the whole story of a contact, company or deal before a call. The data already exists in three places: released mail (`capture_items`, #69), notes (#58) and the audit log (ADR-0010). This change reads them into one newest-first list per record. `Depends on` adds #69 to the issue's #57 and #58 because the mail source calls its `capture_items` table.

## What changes

- `GET /records/contacts/:id/timeline`, `GET /records/companies/:id/timeline` and `GET /records/deals/:id/timeline` return `{ entries, next }`, newest first, keyset-paged.
- Entries are `TimelineEntryView` (shared type): `mail` (sender, subject, snippet, received time), `note` (body) and `change` (operation, changed column names, actor).
- `records` merges the sources; `capture` exports a read of released mail by sender address and `audit` exports a read of one row's events, each through its `index.ts`.

## Out of scope

- Meetings: calendar events (#72) have no attendee identity yet, so none can be tied to a record. A later change adds a source.
- Tasks, sent mail, any web UI, new tables or migrations, and per-user mail visibility (workspace-wide, as #69 and #72).
- Editing or deleting timeline entries.
