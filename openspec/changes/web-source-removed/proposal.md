Depends on: #287
Touches: evidence, decisions, apps/web/src/api.ts, apps/web/src/SourcePopover.tsx, apps/web/src/ValueHistoryPanel.tsx, apps/web/src/InboxPage.tsx

# The web app shows "Source removed" where a quote was deleted

Story: US-0302
Feature: F-03
Requirement IDs: CAP-90..95

## Why

After #287 the API returns `quote: null` (with `quoteRemoved: true` on field evidence) when a mailbox purge or sender exclusion deleted the quote. The web app must show that instead of an empty quote or an error. Release together with #287.

## What changes

- `apps/web/src/api.ts`: the proposals client accepts `evidenceQuote` null (a blank string is still malformed); the evidence client passes a null `quote` through.
- `SourcePopover`, `ValueHistoryPanel` and the inbox card show "Source removed" in place of the quote when it is null, with no quote element. Value, model, confidence and time still show where the view has them.
- MODIFIED: EVD-54, EVD-35, DEC-40, DEC-41.

## Out of scope

- API, database and shared-type changes (#287 does them).
- `memory_facts` quotes and `FactsPanel` (#314).
- New styling: the text uses the existing `muted` class (there is no `docs/design` folder).
