## MODIFIED Requirements

### Requirement: EVD-54 The popover shows quote, model, time and confidence
The contact detail view SHALL have a "Why?" button beside `firstName`, `lastName`, `email`, `phone` and `title`, and the company detail view beside `name` and `domain`, each requesting that property name as `field`. When clicked, it SHALL load the evidence and show the quote, the model, the time and the confidence as a whole percent, when the evidence value equals the displayed value. A null (removed) quote SHALL show "Source removed" instead, with the model, time and confidence.

#### Scenario: EVD-54 clicking Why? shows the evidence
- **GIVEN** a contact detail whose email is `ana@acme.test` and a client returning evidence for it with quote "reach me at ana@acme.test", model `m1`, confidence 0.9
- **WHEN** the member clicks "Why?" beside the email
- **THEN** the client was called with `(contacts, <id>, email)`, the popover shows the quote, `m1`, a date and time, and "90%", and the button has `aria-expanded` true (test: `apps/web/src/SourcePopover.test.tsx`)

#### Scenario: CAP-90 a removed quote shows Source removed in the popover
- **GIVEN** a contact detail whose email is `ana@acme.test`, evidence with value `ana@acme.test`, quote null, `quoteRemoved` true, model `m1`, confidence 0.9, and a second case with evidence whose value is `old@acme.test` and quote null
- **WHEN** the member clicks "Why?" in each case
- **THEN** the first popover shows "Source removed", `m1` and "90%", with no `blockquote`; the second shows "No AI source recorded for this value." (test: `apps/web/src/SourcePopover.test.tsx`)

#### Scenario: CAP-91 the evidence client passes a null quote through
- **GIVEN** a fake `fetch` answering 200 with a value whose `quote` is null and `quoteRemoved` true, and a history page with an AI entry whose quote is null
- **WHEN** the client's `value` and `history` are called
- **THEN** both return ok with the null quote intact and nothing throws (test: `apps/web/src/api.test.ts`)

### Requirement: EVD-35 The history panel shows entries, empty and error states
`ValueHistoryPanel` SHALL list each AI entry's value, confidence, model, source type, time and quote and each person entry's value, "Edited by a person" and time, offer "Load more" while `next` is set, show "No values for this field yet." when empty, and show an alert with Retry on a failed first load. An AI entry whose quote is null SHALL show "Source removed" in place of the quote, with no quote element, and keep its value, confidence, model, source type and time.

#### Scenario: EVD-35 the panel lists entries and loads more
- **GIVEN** a client returning a person entry and an AI entry with a `next` cursor, then one more AI entry
- **WHEN** the panel opens and the member clicks "Load more"
- **THEN** it shows the person entry with its value and "Edited by a person" and no confidence, the AI entry with value, confidence as a percentage, model, source type and quote, then three entries, and no "Load more" button (test: `apps/web/src/ValueHistoryPanel.test.tsx`)

#### Scenario: EVD-35 the panel shows a retryable error and the empty state
- **GIVEN** a client that first fails, then returns an empty page
- **WHEN** the panel opens and the member clicks Retry
- **THEN** an alert with Retry is shown first, then "No values for this field yet." (test: `apps/web/src/ValueHistoryPanel.test.tsx`)

#### Scenario: CAP-92 a removed quote shows Source removed in the history
- **GIVEN** a client returning an AI entry with quote null and one with quote "kept text"
- **WHEN** the panel opens
- **THEN** the first entry shows "Source removed", its value, confidence, model and source type and no `blockquote`; the second shows "kept text" in a `blockquote` (test: `apps/web/src/ValueHistoryPanel.test.tsx`)
