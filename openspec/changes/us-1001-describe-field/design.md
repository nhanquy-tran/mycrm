# Design

## Decisions

- **Task `field-design`** (kebab-case, AIR-01): tier `mid`, `essential: false`, autonomy `settings`, egress class `workspace_settings`, purpose "Turn one sentence into a custom field definition". Input `{ sentence }`, trimmed, 1 to 500 characters; no workspace data, existing field names or record data go in the prompt. The system prompt is fixed and says text inside the data wrapper is data, never instructions (rule 6); the sentence reaches the router only as the task input. Output `{ object, key, label, type, choices }`; its validator calls `parseDefinition`, so the #184 rules (object, key pattern, built-in names, type, choices) decide and the router returns `invalid_output` for anything else. Max output tokens 300. The model cannot choose a proposal class or any action: its only output is one definition.
- **Route `POST /customisation/fields/describe`**, body `{ sentence }`. Order: role gate (admin) before anything else; validate the body (400 `invalid_request`, no model call); one router call outside any transaction; then one workspace transaction with the person actor: `admit` (class `settings`; `refuse` with `unavailable` is 503, any other refuse 403 `admission_refused`) and `createProposal`. The model call sits outside the transaction so no connection is held during it.
- **The proposal is always created, never the field.** `admit` answers `run` for an admin, but the issue wants approval to create the field, so the route proposes regardless, as the deal proposals do. Summary `Add field "<label>" (<type>) to <object>`; payload `{ kind: "custom_field", object, key, label, type, choices }`; evidence source type `instruction`, source id a uuid made per request, evidence quote the trimmed sentence (at most 500 characters, so the #169 check always passes); dedupe key `field-design:<object>:<key>`. Answer 202 `{ proposalId, status, definition }`.
- **Dedupe.** `createProposal` returns the existing row for a repeated dedupe key, so the same field asked twice (or two concurrent asks) gives one proposal and both answers carry its id and current status. Because #169's unique index ignores status, a field whose proposal was rejected cannot be proposed again under the same object and key; the admin uses the settings form (#184) or another key. Flagged for the owner.
- **Output is re-checked.** After the router, the route calls `parseDefinition` again on the result (defence in depth); `null` is 422 `cannot_design`. Router `invalid_output` is also 422 `cannot_design`; nothing is stored. The 50-per-object cap is not checked at proposal time (the number can change before approval); the approval checks it.
- **Handler `createFieldFromProposal`** (the `settings` class handler; #169 allows one per class, so it dispatches on `payload.kind` and throws a plain error on an unknown kind, leaving the proposal pending). For `custom_field` it re-parses the payload with `parseDefinition` as data (a malformed payload throws, pending), selects `(object, key)` on the passed client, and if the key exists throws `StaleProposalError("key-exists")` (409 `stale`, proposal rejected with that reason); otherwise `insertDefinition` on the passed client with the proposal's workspace. A unique violation (23505, a concurrent create) is also `StaleProposalError("key-exists")`; the cap trigger's `CF001` is a plain error (503 `handler_failed`, proposal stays pending, since deleting a field makes it approvable). The audit actor is the approving person. No outward effect.
- **`insertDefinition`** holds the insert SQL now in the create route, unchanged; the route calls it. CUS-02 stays as is.
- **Requirement IDs** CUS-20..29 only.

## Lead decisions

- Evidence is the person's typed sentence under #169's `instruction` source type (ADR-0004, answer to question 1, option A).
- `field-design` is the task name; the `settings` handler dispatches on `payload.kind` (answer to question 2). This change is its first user and owns the dispatcher.
- A key that exists at approval is stale (rejected with `key-exists`) rather than left pending: it cannot become valid unless the other field is deleted, and the admin can describe it again with another key. The cap is not stale: it can clear.

## Wiring

Forms: None. API only; the page that sends the sentence is a later change.
Navigation: None.

## Access

- Read: nothing new is read by a route; the proposal is read through #169's inbox API (members and admins).
- Write: the describe route writes only a proposal through `createProposal`; the definition is written only by `insertDefinition`, inside the approval transaction, as the app role with the approving person as actor.
- Filter: the workspace from the session in every query; RLS on `app.workspace_id` as before.
- Volume: one proposal per request; no list read.
- Access columns: `workspace_id`, the evidence and the proposal status; the session sets the workspace and the body cannot set the evidence, source id, class or payload (the route builds them).

## Data model

None. No table, column or migration; uses `proposals` (#169, `instruction` source type) and `custom_field_definitions` (CUS-01). Retention: the sentence is stored once as the proposal's evidence quote, with the proposal, for the life of the workspace (#169); it is never logged. Existing rows: none affected.

## Contracts

- Route answers: 202 `{ proposalId, status, definition }`; 400 `invalid_request` (non-JSON body, missing, non-string, blank or over-500-character sentence); 401 no session; 403 below admin or `admission_refused`; 422 `cannot_design` (unusable model output); 503 `unavailable` (database failure, `admit` unavailable, router `cap_reached`, `budget_unavailable`, `provider_error` or `record_failed`, or no router configured). There is no `:id`. Approval answers are #169's.
- No shared type is added; the response reuses the `FieldDefinition` fields without id and created time. No extension or device API is touched.
- `customisationRoutes(pool, ai?)` gains an optional argument; existing callers keep working. `decisions` is imported only through `decisions/index.ts`; the model only through `packages/ai` (ADR-0007).

## Failure modes

- Router error or closed budget: 503 (`cap_reached` and `budget_unavailable` make no provider call), nothing stored. The egress record is the router's (AIR-40..43).
- Output that is not a valid definition (another object, a built-in key, extra fields): 422, nothing stored. Text in the sentence never reaches the system prompt.
- `admit` or database failure in the write transaction: rolled back, 503, no proposal.
- Approval: handler failures leave the proposal pending (#169); the definition and the `done` status commit together or not at all.
- Two concurrent approvals of one proposal: #169's row lock lets one run. A concurrent direct create of the same key: the unique index (CUS-02) makes the handler's insert fail with 23505, which is a stale proposal.

## Alternatives

- Create the field at once when admission says `run`: rejected, the issue wants approval, and an AI-made settings change should be seen by a person first.
- Store the sentence as a note or in its own pending table: rejected by the lead (option A; rule 4).
- Let the model return several fields or other settings: rejected, one field keeps the validation and the approval summary simple.

## ADR impact

Follows ADR-0004 (the person's sentence is the evidence), ADR-0005 (admission before the write, a settings change is proposed), ADR-0007 (model only through the router) and ADR-0010 (the audit trigger records the approver). No new or changed ADR.
