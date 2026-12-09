# Questions for US-0605 (#180): stage moves proposed with the triggering sentence

No spec was written: the issue needs a behaviour the proposals API (#169, change `us-0702-decision-inbox`) does not offer, and `Touches` for this issue is `records` only.

## 1. How is a stale proposal "rejected with a reason"?

The issue: "stale proposals (stage already changed) are rejected with a reason".

What #169 gives a handler (its `design.md`):
- A handler that throws leaves the proposal `pending` and the answer is 503 `handler_failed`.
- Only a person can leave `pending`. The transition trigger requires `decided_by` and `decided_at`, and the table has no reason column.
- `registerHandler` is described as final ("does not change in those items"), and only `decisions` may write `proposals`.

So a stale stage move can only fail or stay pending today. It can never be `rejected` with a reason.

Options:
- **A (recommended).** Amend #169 before it is built: a handler may throw `StaleProposalError(reason)`, exported from `decisions/index.ts`. Approve then records status `rejected` with `decided_by` set to the approver and a new `reject_reason` code column (a short code, never mail text), and answers 409 `stale`. #180 depends on that amendment and touches only `records`.
- **B.** Ship a separate decisions item that adds system rejection with a reason (the actor is `system`, so `decided_by` may be null). #180 then depends on that item.
- **C.** Accept the weaker behaviour: a stale proposal answers 409 `stale` from the handler and stays `pending`. A person rejects it by hand. This does not meet the issue text.

## 2. What starts the "on new mail for a deal" check, and how is a repeat prevented?

Nothing records that a released mail was already checked against a deal, so a worker sweep would call the model again on every tick.

Proposed: a records-owned table `stage_checks (workspace_id, source_id, deal_id, unique (workspace_id, source_id, deal_id))`. A worker job claims a row with `on conflict do nothing` before the model call, so a mail is checked once per deal. That makes this a risky change (new stored data, RLS, audit trigger, harness fixture).

Alternative: call `stage.propose` from the release or resolve path in `capture` or `entity-resolution`. That touches those capabilities and the issue names `records` only.

Please confirm the sweep with `stage_checks`, or choose the hook.

## 3. Which mail belongs to a deal?

`deals` links to a contact and a company, and `capture_items` has only a sender address. Proposed: released mail whose sender matches the deal contact's email. A deal with no contact or no email is skipped. Is that enough for the first version?

## 4. Which stage counts as a move?

Proposed: the model may name only a stage of this workspace (by id, validated before any proposal), different from the deal's current stage, with a confidence of at least 0.7. Is a fixed threshold acceptable?

## Likely size once answered

About 10 to 12 scenarios: task output validation, the proposal with evidence and a trigger sentence quote (`source_type` `message`), the `admit` mapping for `stage_move`, the handler moving the stage with evidence, the stale case, idempotence, cross-workspace isolation, and a model or store failure that fails closed. No split is needed if #169 is amended as in option A.
