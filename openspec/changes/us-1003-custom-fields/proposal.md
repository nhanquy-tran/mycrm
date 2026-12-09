Depends on: #58, #118
Touches: customisation, records, evidence, apps/api/src/app.ts, packages/shared/src/index.ts

Story: US-1003
Feature: F-10
Implements #184

# No-code custom fields on contacts, companies and deals

## Why

US-1003: an admin wants plain no-code fields so simple changes stay simple. Today a business can only use the built-in columns.

## What changes

- New capability `customisation` (`apps/api/src/capabilities/customisation/`), exposed through `customisationRoutes`.
- Migration `NNNN_custom_fields.sql`: tables `custom_field_definitions` and `custom_field_values` (owner `customisation`), RLS forced, audit trigger, and an after-delete trigger on `contacts`, `companies` and `deals` that deletes that record's values.
- Admin API: create, list and delete a definition (object, key, label, type `text`, `number`, `date` or `choice`, choices for `choice`).
- Member API: set or clear one value on a record, and read a record's custom fields with their values.
- Values are checked against the definition's type, and only objects in the evidence `RECORD_TABLES` list are accepted. The allow-list of #118 stays the list of built-in fields; a custom key is allowed only while its definition exists.

## Out of scope

- Custom objects, web pages and forms, import/export of custom fields, filtering or sorting by a custom field.
- AI-written custom values and evidence for them: the evidence allow-list (EVD-70) stays static, so only people write custom values here. The lock of #118 (a person's edit wins) has nothing to guard yet; the follow-up that lets AI write custom values extends the allow-list and `applyAiValue` and records a person edit per custom write.
- Renaming a key or changing a type after creation (delete and recreate).
- Docs updates (see NOTES.md).
