Depends on: #184, #169
Touches: customisation, apps/api/src/capabilities/customisation/routes.ts, apps/api/src/capabilities/customisation/index.ts, apps/api/src/app.ts, apps/api/src/main.ts

Story: US-1001
Feature: F-10
Implements #186
Requirement IDs: CUS-20..29

# Add a field by describing it in a sentence

## Why

US-1001: an admin wants to say "a renewal date on deals" and get the field, without learning the settings form. The model turns the sentence into a field definition; because it is a `settings` change made by an AI, it waits in the decision inbox as a proposal, and approving it creates the definition through the same create path as `POST /customisation/fields` (#184).

## What changes

- Task `field-design` (tier mid, autonomy `settings`, data class `workspace_settings`) turns one sentence into `{ object, key, label, type, choices }`, checked by `parseDefinition` (the #184 rules).
- `POST /customisation/fields/describe` (admin) calls the task through `describeField` and stores a pending `settings` proposal with `createProposal` (#169), evidence source type `instruction`, the typed sentence as the evidence quote.
- `insertDefinition` is the create path of `POST /customisation/fields` moved into a function, so the route and the approval handler share it.
- `createFieldFromProposal` is the `settings` handler, registered with `registerHandler` and dispatching on `payload.kind` (`custom_field`); it creates the definition when the proposal is approved. Later `settings` proposals add their kind to it.
- `registerFieldHandler` registers it once at API start-up; `customisationRoutes` takes the AI router as an optional second argument.

## Out of scope

- A page or form for typing the sentence (a later web change; #185 is the settings page).
- Describing an object, a rename, a delete or an edit of a field; this adds one field.
- Changing the unique key of proposals, the inbox page, undo.
- Translating labels; the key is always `a-z0-9_`.
