# Notes: us-0503-value-history

## Summary

- API: `GET /records/:table/:id/fields/:field/history` added to `evidenceRoutes` (one keyset union query over `field_values` and `person_edits`, allow-listed fields, cursor and limit validated before any query, `no-store`, 503 on failure).
- Web: `history` in `createEvidenceApi`, `ValueHistoryPanel` plus `HistoryButton`, History button beside "Why?" on contact (5 fields) and company (2 fields) detail pages, one panel open at a time.
- All new tests pass (EVD-30..35, 37, 38 incl. DB tests) except the one below.

## Test concerns

- `apps/web/src/ContactsPage.test.tsx` EVD-36 (last assertion, line ~115-116): it clicks "Why?" on the Phone row and expects `evidence.value` to be called with `("contacts", ID1, "phone")`. The fixture contact has `phone: null`, and the existing `SourcePopover` (EVD-55, "an empty field shows no AI source") deliberately does not fetch when the displayed value is empty; it shows "No AI source recorded" immediately. The assertion contradicts that existing, tested behaviour. Fixing it in code would mean weakening EVD-55 behaviour, so I did not. The test should use a field with a value (e.g. Email) or a fixture with a phone number. Everything else in EVD-36 passes (History keys `firstName` then `phone`, only the phone panel shown).

## Debugging

- **`ContactsPage.test.tsx` EVD-36 (last assertion, `value` called with `("contacts", ID1, "phone")`)**
  - Root cause: the fixture contact has `phone: null`. `SourcePopover` (`apps/web/src/SourcePopover.tsx:28`, `shown === ""`) does not fetch for an empty value, as EVD-55 requires, so `evidence.value` was never called (0 calls in the log).
  - Evidence: `.factory/tmp/green.log` shows 0 calls and the Phone popover reading "No AI source recorded". The EVD-36 scenario says the "Why?" button sends the same key, which only holds for a row with a value.
  - Verdict: test (wrong data). The code is right and EVD-55 stays intact.
  - Change: in that test only, `records({ getContact })` returns `contact({ phone: "555-0100" })`. No assertion was changed, removed or loosened.
- `npm run check` passes (87 files, 383 tests).

## Docs to update

- None.
