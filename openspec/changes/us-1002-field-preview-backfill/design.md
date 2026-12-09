# Design

## Decisions

- **Task** `field-fill` in `customisation/fill.ts`: tier `small`, `essential: false`, autonomy `settings`, data classes `mail_metadata`, `mail_body`, `workspace_settings`; purpose "Read one field's value from one mail". Input `{ label, type, choices, subject, snippet }` (null becomes `""`, mail parts cut to 1000 characters); mail text goes only in the router's data wrapper (AIR-06, rule 6), never into the system prompt. Output `{ value, quote, confidence }`, `value` null when the mail does not say.
- **Output filter** (`parseFill`): keep only when `validateCustomValue(type, choices, value)` (#184's rule, trimmed) accepts, `confidence >= DEFAULT_CONFIDENCE_THRESHOLD` (0.75) and the trimmed quote (1 to 200 characters) is a case-insensitive substring of subject or snippet. Else the record counts as "no value". Extra properties are dropped. Router `invalid_output` is also "no value".
- **Samples** (`pickSamples`): contacts of the workspace with an email, each paired with its newest `released` capture item whose `lower(sender)` equals `lower(email)` and whose subject or snippet is not blank (a blank mail is skipped, never sent to the model). Order by that mail's `(received_at, id)` desc. Preview takes 5, backfill 50. Contacts that already have a `custom_field_values` row for the definition, or whose winning `custom.<key>` value (read through `evidenceTx(...).getWinningValue`, never raw SQL on evidence tables) is a person's edit or clear made after the definition's `created_at`, are left out, so they use no sample slot or model call.
- **Routes**, admin role before any work (viewer or member 403, no session 401). A non-uuid `:id`, an unknown definition or another workspace's is 404; an object other than `contacts` is 422 `object_not_supported`. Preview answers 200 `{ samples: [{ recordId, value, quote, confidence }] }` (value, quote and confidence null for "no value"), `cache-control: no-store`. Backfill answers 201 `{ id, summary, count }`; with no value found it answers 200 `{ count: 0 }` and stores nothing.
- **Transactions**: admission, the definition read and the sample read run in one short workspace transaction that is then released; the model calls run with no connection held; a second workspace transaction stores the proposal. No pooled connection is held across the up-to-50 provider calls.
- **Admission** (ADR-0005): both routes run `admit` class `settings` with the person actor in the workspace transaction; `refuse` answers 403 `admission_refused` (reason `unavailable` 503) before any model call. The backfill always stores a proposal, whether admission answers `run` or `propose`, because the values are AI-written.
- **Fail closed**: router `cap_reached`, `budget_unavailable`, `provider_error`, `record_failed`, `input_invalid` and `unknown_task` stop the run at once and answer 503 `unavailable`; the backfill stores no proposal. Calls run one at a time, so a closed budget stops after the first call.
- **Proposal** (`createProposal`, #169): class `settings`, payload `{ kind: "custom_field_backfill", definitionId, object, key, model, items: [{ recordId, value, sourceId, quote, confidence }] }`, summary `Fill "<label>" (<key>) on <n> contacts from mail` (no mail text), evidence source type `message`, source id and quote those of the first item (the quote is mail text shown to members and admins, never logged), no dedupe key (a rejected run must be repeatable).
- **Approval** (the `settings` class handler that the #186 build adds as settingsHandler in `describe.ts` and registers in `main.ts`; it dispatches on `payload.kind`; no model or network call): kind `custom_field_backfill` re-validates the payload as data (uuids, 1 to 50 items, each value through `validateCustomValue`, quote 1 to 200 characters, confidence 0 to 1) and throws on a malformed one (proposal stays pending). A definition that no longer exists throws `StaleProposalError("field-gone")`. Per item, in the approval transaction: skip when the contact no longer exists, when a `custom_field_values` row exists, or when `getWinningValue` for `custom.<key>` has source `person` and a `createdAt` later than the definition's `created_at`, compared as timestamps, not strings (a person's edit or clear wins, ADR-0004; evidence left from a deleted field with the same key is older than the new definition and does not count, since deleting a definition cascades only `custom_field_values` and `field_values` is append-only); otherwise `evidenceTx(client).insertValue` (source type `message`, the item's source id and quote, model from the payload, task `field-fill`, confidence) and an insert into `custom_field_values` with `updated_by` the approving admin, `on conflict (definition_id, record_id) do nothing`. All items share one transaction: a failure rolls everything back and the proposal stays pending. #169's guarded status update stops a second approval.
- **Evidence**: `field_values` stays append-only; the transaction form of `insertValue` accepts `custom.<key>` (pattern `^[a-z][a-z0-9_]{0,39}$`); the pool form, `recordValue`, `findValue` and the review-queue write still reject it. #174 also modifies EVD-71 (the `fact:` form); the delta here carries both, so whichever lands second keeps both. This change builds after #174 (`Depends on: #174`, which is us-0801-extract-facts).
- **Privacy**: mail text appears only in the router's data block, the preview response and the proposal's evidence quote; never in logs, errors or the egress log.

## Lead decisions

- Handler name (architect finding 1): spec PR 242 was closed; #186's spec merged through #229 (code not yet built). Its design names the `settings` handler settingsHandler in `describe.ts`, registered in `main.ts`, and answers 202 for the describe route. This change extends that handler by adding a `payload.kind`; it registers no new handler. The build starts only after #186 and #174 are built (`Depends on: #186, #174`). If the builder finds no settingsHandler, it stops and reports instead of creating a second `settings` handler. The backfill route keeps its own 201 `{ id, summary, count }` answer because it is a different route.
- Recreated field (architect finding 2): evidence for `custom.<key>` older than the definition's `created_at` is ignored by the skip rule and by sampling. Readers of the field's value use `custom_field_values`, which the delete cascades, so no migration and no evidence delete are needed. Purging old `field_values` rows on a field delete is left out (append-only, ADR-0004).

## Wiring

Forms: None. API only; the web page is a later item.
Navigation: None.

## Access

- Read: members and admins read the proposal through #169's `GET /proposals`; preview and backfill read `contacts`, `capture_items` and `custom_field_values` as `mycrm_app` under RLS on `app.workspace_id`.
- Write: backfill writes one `proposals` row; approval writes `field_values` and `custom_field_values` through the handler, as the approving person; preview writes nothing.
- Filter: every query runs in the workspace transaction, filters by `workspace_id` (RLS) and by the definition's object.
- Volume: the sample query is limited in SQL to 5 or 50 rows; the payload holds at most 50 items; no unbounded read.
- Access columns: `workspace_id` and `updated_by` come from the session or the proposal and the approver, never from the body or the model output.

## Data model

None. No table or column and no migration. Uses `custom_field_values`, `field_values` and `proposals` as they are; retention is theirs. Existing values are never overwritten.

## Contracts

- `POST /customisation/fields/:id/preview`: 200, 401, 403 role or `admission_refused`, 404, 422 `object_not_supported`, 503 `unavailable`.
- `POST /customisation/fields/:id/backfill`: 201, 200 `{ count: 0 }`, plus the same errors.
- Proposal payload kind `custom_field_backfill`, read only by the handler. `evidenceTx(...).insertValue` accepts `custom.<key>`. No shared type, device API or extension change.

## Failure modes

- Router, budget or admission failure: 503 or 403, nothing stored, no partial proposal.
- Approval handler failure: rolled back, proposal pending; a deleted definition rejects it as stale.
- A deleted contact, an existing value or a person's edit at approval: that item is skipped, the rest apply.
- A field deleted and recreated with the same key: older person edits, clears and AI rows for `custom.<key>` do not block or skip items.

## Alternatives

- Run the backfill in the handler through the model: rejected, handlers make no outward call (#169), so values are computed when the proposal is made.
- Write the 5 preview values straight away: rejected; the admin should see them before anything is written.
- Backfill all contacts in one run: rejected for cost; 50 per run, repeatable.

## ADR impact

Follows ADR-0004 (quote, model, confidence on every value; a person's edit wins), ADR-0005 (admission on both routes and on approval), ADR-0007 (one router task) and ADR-0010 (audited writes). No new or changed ADR.
