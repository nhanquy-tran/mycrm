Depends on: #184
Touches: customisation, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/ContactsPage.tsx, apps/web/src/CompaniesPage.tsx, apps/web/src/DealsPage.tsx

# Custom fields settings page and fields on record pages

Story: US-1003
Feature: F-10
Implements #185
Requirement IDs: CUS-10..19

## Why

US-1003: an admin wants plain no-code fields. #184 built the API; this item gives it a screen. An admin manages fields on a settings page, and members see and edit the values on the contact, company and deal pages.

## What changes

- `createCustomisationApi` (new `apps/web/src/customisationApi.ts`): the web client for `/api/customisation`.
- `FieldsSettingsPage` at `/settings/fields`, admin only: pick an object, list its fields, add a field, delete a field after typing its key.
- `CustomFieldsPanel`: one panel on the detail page of a contact, company and deal. Members edit one field at a time with an input that matches the type; viewers read only.
- Header link "Fields" for admins. The root component builds the client once and passes it to the pages.

## Out of scope

- Rename: #184 has no rename (key and type never change). "Archive" is delete with the key typed, as #184 defines. A label edit needs a `PATCH` route and its own change.
- Custom fields on create/edit forms, in lists, filters or views; custom objects; import/export; source popovers or history for custom values; AI-written values.
