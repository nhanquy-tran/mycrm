# Design

## Decisions

- Task `field-design` in `apps/api/src/capabilities/customisation/describe.ts`: tier `mid`, not essential, autonomy `settings`, egress data class `workspace_settings`, purpose "Turn an admin's sentence into one custom field definition". Input `{ sentence }`; the sentence is rendered only as data (AIR-06), never into the system prompt. Output JSON `{ object, key, label, type, choices }`; the output validator is `parseDefinition` from #184 (object in contacts, companies, deals; key pattern; not a built-in field; type; choices only for `choice`, 1 to 20; label 1 to 100). Any other property the model returns is dropped, because the payload is built only from the parsed value. Output limit 200 tokens.
- Route `POST /customisation/fields/describe`, admin role required before any work. Steps: parse the body (sentence a string, trimmed, 1 to 500 characters, else 400 `invalid_request`); run `field-design` with the session's workspace and the person actor; `invalid_output` answers 422 `not_understood`; any other router error (`provider_error`, `cap_reached`, `record_failed`, `input_invalid`, `budget_unavailable`, `unknown_task`) answers 503 `unavailable`. Then, in one workspace transaction with the person actor: admission with class `settings` (refuse `role`, `not_a_member` or `workspace_mismatch` answers 403 `admission_refused`; refuse `unavailable` answers 503); if the object already has the key answer 409 `duplicate`, if it has 50 definitions answer 409 `limit_reached` (advisory: the database decides again at approval); then `createProposal` with class `settings`, payload `{ kind: "custom_field", object, key, label, type, choices }`, summary `Add <type> field "<label>" (<key>) to <object>` (with `: a, b` choices for `choice`), source type `instruction`, source id a new random uuid, evidence quote the trimmed sentence, no dedupe key. Answer 201 `{ id, summary }`.
- Always a proposal: admission answers `run` for an admin's `settings` action, but the definition is AI-written, so the route stores it for approval and never inserts a definition. Admission still gates role and workspace.
- `createDefinition(tx, workspaceId, input)` holds #184's insert and its returned columns; the create route and the handler both call it, so the unique index, the CF001 cap trigger and the audit trigger apply to both. Route behaviour of #184 does not change.
- `settingsHandler(client, proposal)`: kind `custom_field` runs `parseDefinition` on the payload again (null throws, a handler failure) and `createDefinition` on the passed client with the proposal's workspace. SQLSTATE 23505 throws `StaleProposalError` with code `key-exists`; CF001 throws it with `limit-reached`; any other kind or error throws, so the proposal stays pending (503 `handler_failed`). The handler makes no model or network call. `main.ts` registers it once with `registerHandler` for `settings`; later settings kinds add a case here.
- Approval is admins only: #169's approve admits the approver with class `settings`, which refuses a member (`role`) with 403 `admission_refused`; the proposal stays pending.
- `instruction` exists only on proposals. This change writes no `field_values` or `review_items` row and does not widen their `source_type` checks, which keep refusing `instruction`.
- The sentence lives only in the proposal's evidence quote: never logged, never in an error body or the egress log, never used as a key.

## Wiring

Forms: None. API only; the sentence form is a later item.
Navigation: None.

## Access

- Read: the proposal through #169's `GET /proposals` (members and admins, RLS on `app.workspace_id`); definitions through #184's routes.
- Write: the describe route writes one `proposals` row through `createProposal`; the handler writes one `custom_field_definitions` row through `createDefinition`; both as `mycrm_app` in the workspace transaction with the person actor.
- Filter: every query runs in the workspace transaction; the duplicate and cap checks select `custom_field_definitions` by object (and key) under RLS.
- Volume: the cap check is a `count(*)::int` in SQL (pg returns bigint as a string) over at most 50 rows; no list read.
- Access columns: `workspace_id` comes from the session (route) or the proposal row (handler), never from the body or the model output; the decider is set by #169.

## Data model

None. No new table or column and no migration. Uses `proposals` (#169, source type `instruction`) and `custom_field_definitions` (#184) as they are. Retention is theirs.

## Contracts

- `POST /customisation/fields/describe`: 201 `{ id, summary }`; 400 `invalid_request`; 401; 403 role or `admission_refused`; 409 `duplicate` or `limit_reached`; 422 `not_understood`; 503 `unavailable`. Error bodies name no model, database or sentence text.
- Proposal payload `{ kind: "custom_field", object, key, label, type, choices }`, read only by the handler.
- `createApp` takes an optional `customisation: { ai }` dep; without it the describe route answers 503 `unavailable`. `main.ts` passes the router it already builds. No shared type, extension or device API changes.

## Failure modes

- Router error or cap: 503, no proposal (the router already wrote its egress row).
- Invalid output: 422, no proposal.
- Admission refuse, database error or audit failure in the describe transaction: rolled back, 403 or 503, no proposal.
- Handler: a duplicate key or a full object at approval rejects the proposal as stale; any other failure rolls the approval back and the proposal stays pending. Nothing outward happens.

## Alternatives

- Create the definition directly when an admin types the sentence: rejected; the value is AI-written and the issue asks for approval.
- Admit as an agent actor: rejected; `settings` is `off` for agents by default (ADR-0005), so the feature would never work, and a person did ask.
- A dedupe key from the sentence: rejected; #169's unique index covers every status, so a rejected sentence could never be proposed again.
- Put the sentence in the summary: rejected by the lead; ADR-0004 wants it as evidence.

## ADR impact

Follows ADR-0004 (the typed sentence is the evidence, source `instruction`), ADR-0005 (admission on describe and on approval; settings proposals wait for an admin), ADR-0007 (one router task with egress) and ADR-0010 (both writes audited with the person). No new or changed ADR.
