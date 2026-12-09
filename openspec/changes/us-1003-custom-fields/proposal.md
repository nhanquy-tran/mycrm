Depends on: #58, #118
Touches: customisation, records, evidence, apps/api/src/app.ts, packages/shared/src/index.ts, packages/db/migrations

Story: US-1003
Feature: F-10
Implements #184

# No-code custom fields on contacts, companies and deals

## Why

US-1003: an admin wants plain no-code fields so simple changes stay simple. Today a business can only use the built-in columns. The issue requires custom values to go through the field allow-list and person-edit locks of #118, so a value a member typed is never overwritten by a later AI write (ADR-0004).

## What changes

- New capability `customisation` (`apps/api/src/capabilities/customisation/`), exposed through `customisationRoutes`.
- Migration `NNNN_custom_fields.sql`: tables `custom_field_definitions` and `custom_field_values` (owner `customisation`), RLS forced, audit trigger, and an after-delete trigger on `contacts`, `companies` and `deals` that deletes that record's values.
- Admin API: create, list and delete a definition (object, key, label, type `text`, `number`, `date` or `choice`, choices for `choice`).
- Member API: set or clear one value on a record, and read a record's custom fields with their values. Every set or clear records a person edit for the field `custom.<key>` in the same transaction, through the evidence transaction form of #118.
- Evidence allow-list (EVD-71, modified): a person edit and the winner read also accept a field `custom.<key>` whose key has the definition key format. AI evidence for custom fields stays rejected.
- Contact merge: customisation exports `moveCustomValues`, and the records merge calls it before deleting the dropped contact, so custom values survive an accepted merge.

## Out of scope

- Custom objects. Web pages and forms: the settings page and the record-page fields are #185, which depends on this issue.
- Import/export of custom fields, filtering or sorting by a custom field.
- AI-written custom values and AI evidence for them: the evidence allow-list accepts custom fields for person edits and the winner read only, and the records AI write path keeps rejecting them. The follow-up that lets AI write custom values extends both.
- Renaming a key or changing a type after creation (delete and recreate).
- Docs updates (see NOTES.md).
