Depends on: #186, #185
Touches: customisation, apps/web/src/customisationApi.ts, apps/web/src/FieldsSettingsPage.tsx

# Describe a field in a sentence on the fields settings page

Story: US-1001
Feature: F-10
Implements #241
Requirement IDs: CUS-40..49

## Why

US-1001: an admin wants to add a field without filling in a form. #186 built `POST /customisation/fields/describe`; #185 built the fields settings page. This item puts a sentence box on that page.

## What changes

- `describeField` on the web client `createCustomisationApi` (from #185): posts `{ sentence }` and maps the answers.
- `DescribeFieldForm` on `FieldsSettingsPage`, admins only: a text box (max 500 characters) and a "Describe field" button. A 201 shows the pending proposal's summary with a link to `/inbox`. Failures show plain messages and keep the text.

## Out of scope

- Approving the proposal on this page (the inbox does it), editing a proposal, more than one field per sentence.
- Any API change: the route and its answers are #186's.
- A header or inbox change.
