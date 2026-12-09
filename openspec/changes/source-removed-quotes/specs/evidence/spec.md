## MODIFIED Requirements

### Requirement: EVD-02 Every AI-written value requires complete evidence in the database
An AI-written value SHALL NOT be stored without complete evidence: `quote`, `model`, `task`, `confidence`, `source_type` and `source_id` MUST be non-blank and non-null, `confidence` MUST be between 0 and 1, and `source_type` MUST be one of `message`, `event`, `transcript` or `note`; the database SHALL enforce this. The only exception is a `quote` deleted because its source mail was purged or excluded: it MAY be null, and only together with `quote_removed_at`.

#### Scenario: EVD-02 an insert missing any evidence column fails
- **GIVEN** a workspace A and a complete evidence row
- **WHEN** the table owner inserts a row missing `quote`, then `model`, then `task`, then `confidence`, then `source_type`, then `source_id`, one column at a time
- **THEN** each insert fails with SQLSTATE 23502 and no such row exists

#### Scenario: EVD-02 out-of-range confidence and an unknown source type fail, a complete row succeeds
- **GIVEN** a workspace A
- **WHEN** the table owner inserts a row with `confidence` 1.5, a row with `source_type` `web`, and a complete row with `confidence` 0.9 and `source_type` `message`
- **THEN** the first two fail with SQLSTATE 23514 and only the complete row exists

## ADDED Requirements

### Requirement: CAP-70 A value's quote is deleted when its source mail is removed
`removeQuotesForSources` SHALL set `quote` null and `quote_removed_at` on current-workspace `field_values` and `review_items` rows with `source_type` `message` whose `source_id` is a given key (item uuid or `account:messageid`), changing nothing else; no workspace set or a second run MUST change 0 rows. Readers (field evidence, value history, review items, facts) SHALL return a removed quote as null, never text or an empty string, and the memory review MUST NOT propose from such evidence.

#### Scenario: CAP-70 removal nulls the quote, keeps the value and is idempotent
- **GIVEN** in workspace A mail `m1` with source id `a@x.test:msg1`, a field value stored under `m1`'s uuid and a review item stored under `a@x.test:msg1`, one field value from a note, and a field value from `m1` in workspace B
- **WHEN** `removeQuotesForSources` runs as A with both keys of `m1` twice, then with no workspace set, and the readers run: `listFieldEvidence`, the value history route, `listReviewItems`, the facts read, and a memory review whose only change cites a fact backed by the A field value
- **THEN** the first run nulls the quote of the two A mail rows and sets `quote_removed_at` with values unchanged, the note's quote, B's quote, the second run and the unset run change 0 rows, `listFieldEvidence` returns `quote` null and `quoteRemoved` true, the history, review-item and facts reads return `quote` null (not `""`), and the review creates no proposal (tests: `apps/api/src/capabilities/evidence/remove-quotes.db.test.ts`, `apps/api/src/capabilities/memory/review.db.test.ts`)

### Requirement: CAP-71 The database refuses any other change to a quote
`mycrm_app` MUST NOT be able to update a `field_values` or `review_items` quote directly, and a guard MUST refuse any update that is not the removal (quote to null with `quote_removed_at`, nothing else changed).

#### Scenario: CAP-71 direct quote edits and a null quote without a time are refused
- **GIVEN** a field value with a quote in workspace A, connected as `mycrm_app`
- **WHEN** it updates the quote to new text, it sets the quote null with `quote_removed_at`, and the table owner sets the quote null without `quote_removed_at`, and sets it null with `quote_removed_at` while also changing `value`
- **THEN** the two `mycrm_app` updates fail with SQLSTATE `42501`, the two owner updates fail with SQLSTATE `23514`, and the row is unchanged (test: `apps/api/src/capabilities/evidence/remove-quotes.db.test.ts`)

### Requirement: CAP-76 A removed quote shows "Quote removed" with no text
The why? popover SHALL show "Quote removed" and no quote text when the evidence has `quoteRemoved` true, still showing the model, time and confidence, and the value history panel and the inbox SHALL do the same for an AI entry or a proposal whose quote is null; the web proposals client MUST keep such a row.

#### Scenario: CAP-76 the popover and the inbox show quote removed
- **GIVEN** a client returning evidence with `quote` null and `quoteRemoved` true, a history page with an AI entry whose `quote` is null, and an inbox proposal with `evidenceQuote` null
- **WHEN** the member clicks "Why?", opens the value history and opens the inbox, and the real proposals client parses a response holding a row with `evidenceQuote` null, then one holding a blank quote
- **THEN** the popover shows "Quote removed", the model and the confidence and no blockquote, the history entry shows "Quote removed" and no blockquote, the inbox row shows "Quote removed" with no quote text, and the client returns the null-quote row and answers `error` for the blank one, as today (tests: `apps/web/src/SourcePopover.test.tsx`, `apps/web/src/ValueHistoryPanel.test.tsx`, `apps/web/src/InboxPage.test.tsx`, `apps/web/src/api.test.ts`)
