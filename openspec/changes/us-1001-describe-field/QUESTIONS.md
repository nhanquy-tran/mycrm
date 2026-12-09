# Questions for #186 (US-1001: add a field by describing it in a sentence)

No proposal is written yet: one conflict with an open change has to be decided first.

## 1. What is the evidence for a proposal made from a typed sentence?

ADR-0004 and the design of #169 (`us-0702-decision-inbox`) say a proposal cannot be stored without evidence: `source_type` is one of `message`, `event`, `transcript`, `note`, and `source_id` is NOT NULL and non-blank, enforced by a database check.

The input of #186 is a sentence an admin types into the settings screen. It is not a message, event, transcript or note row, so `createProposal` (the only way to make a `settings` proposal that waits for approval) has nothing valid to put in `source_type` and `source_id`.

Options:

- **A (recommended).** #169 adds a fifth `source_type`, `instruction`, whose `source_id` is a uuid made for the request, and the proposal's `summary` carries the typed sentence (trimmed, at most 500 characters, shown to the approver). Smallest change; the person's own words are the evidence, which ADR-0004 allows. It needs #169's check constraint changed before #186 is built.
- **B.** #186 stores each sentence as a `note` row owned by records and uses its id. Needs a note with no contact, company or deal, which `records` does not allow today.
- **C.** #186 skips `createProposal` and keeps its own pending table. Rejected: it bypasses the one inbox and the one admission path (rule 4).

Please pick one. With A, I will write the change with these scenarios (CUS-20..29): a sentence becomes a pending `settings` proposal; the model output is validated by the #184 definition rules (key, type, choices, built-in names, 50 cap); invalid or injected model output creates nothing; a viewer or member is refused (403); a refused admission, router error or cap reached answers 503 and creates nothing; the same sentence twice does not create two pending proposals (dedupe key); approving creates the definition through #184's create path in the approval transaction; approving when the key now exists answers 409 and the proposal stays pending; a rejected proposal creates nothing; the egress log has the call and no sentence text.

## 2. Notes on naming (no decision needed)

- The issue calls the task `field.design`. The router registry accepts only kebab-case names (AIR-01), so it will be registered as `field-design` (tier mid, autonomy `settings`, data class `workspace_settings`).
- `registerHandler` allows one handler per action class (#169), so the `settings` handler must dispatch on a `kind: "custom_field"` field of the payload, and later settings proposals do the same. Please confirm this is acceptable, or say which change should own the dispatcher.
