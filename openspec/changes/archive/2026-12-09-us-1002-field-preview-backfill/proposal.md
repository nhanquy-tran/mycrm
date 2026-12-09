Depends on: #186, #174
Touches: customisation, evidence, apps/api/src/capabilities/customisation/routes.ts, apps/api/src/capabilities/customisation/index.ts, apps/api/src/capabilities/customisation/describe.ts, apps/api/src/capabilities/evidence/store.ts

# Fill a new field on 5 sample records before a backfill approval

Story: US-1002
Feature: F-10
Implements #187
Requirement IDs: CUS-30..39

## Why

US-1002: after an admin adds a field (US-1001), they want to see it filled from evidence on 5 sample records before anything touches the rest. The preview shows the values with their quotes and writes nothing; the backfill is then one proposal that waits for the admin's approval, and approving it writes the values with evidence.

## What changes

- Router task `field-fill` (tier small, not essential, autonomy `settings`): one released mail's subject and snippet plus the definition in, `{ value, quote, confidence }` out.
- `POST /customisation/fields/:id/preview` (admin): runs `field-fill` on the latest released mail of up to 5 contacts and answers the values with quotes. It writes no value, evidence row or proposal.
- `POST /customisation/fields/:id/backfill` (admin): runs `field-fill` over up to 50 contacts and stores one pending `settings` proposal (payload kind `custom_field_backfill`) holding every value found with its quote, mail source id and confidence. It writes no value.
- The `settings` class handler registered by #186 (settingsHandler in `describe.ts`, which the #186 build adds; this change builds only after #186 and #174 are built) gains the kind `custom_field_backfill`: on approval it writes each value with an evidence row (`field_values`, field `custom.<key>`) and a `custom_field_values` row, with no model call.
- `evidence`: the transaction form of `insertValue` also accepts `custom.<key>` (EVD-71 modified, together with #174's `fact:` form).

## Out of scope

- A web page for preview and backfill (a later item under F-10).
- Companies and deals (no mail links to them): the routes answer 422 for any object but `contacts`.
- Contacts beyond the first 50 per backfill: after approving, run it again; filled contacts are skipped.
- Sources other than released mail; editing the proposal before approval; custom objects.
- Writing the 5 preview values: only an approved backfill writes.
