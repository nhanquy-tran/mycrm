Depends on: #184, #169
Touches: customisation, apps/api/src/app.ts, apps/api/src/main.ts

# Add a field by describing it in a sentence

Story: US-1001
Feature: F-10
Implements #186
Requirement IDs: CUS-20..29

## Why

US-1001: an admin wants to customise without an admin or developer. They type a sentence such as "track the renewal date of each contract on deals"; the AI drafts one custom field definition, and the definition waits in the decision inbox until an admin approves it. Approving creates it through the same create path as `POST /customisation/fields` (#184).

## What changes

- Router task `field-design` (tier mid, not essential, autonomy `settings`, data class `workspace_settings`). Its output validator is #184's definition rules (`parseDefinition`), so invalid or injected output never leaves the router.
- `POST /customisation/fields/describe` (admins only): body `{ sentence }`, trimmed, 1 to 500 characters. It runs `field-design` and stores one pending `settings` proposal through `createProposal` (#169) with evidence source type `instruction`, a new uuid as source id and the trimmed sentence as evidence quote. It never creates a definition itself.
- The insert of #184's create route moves into `createDefinition`, used by the route and by the handler.
- `settingsHandler`, registered for the `settings` class at start-up, dispatches on `payload.kind`; kind `custom_field` creates the definition in the approval transaction. A key that now exists or a full object makes the proposal stale (`StaleProposalError`), so it is rejected with a reason.

## Out of scope

- A web form for the sentence and showing proposals on the fields page (a later item; the decision inbox page of #170 shows the summary and quote).
- Custom objects, more than one field per sentence, filling the new field from evidence (US-1002), editing a proposal before approval.
- Any change to `field_values`, `review_items` or their source types: `instruction` is never written there.
- Dedupe of repeated sentences: a second identical request makes a second proposal; approving the second one is rejected as stale.
