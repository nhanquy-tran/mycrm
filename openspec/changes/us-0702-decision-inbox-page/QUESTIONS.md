# Questions for #170 (US-0702 decision inbox page)

The spec is held until these are answered. Requirement IDs DEC-40..49 are reserved for it.

## 1. Where does the evidence quote come from? (blocks the spec)

The issue says each item shows "its summary and the evidence quote". The change for #169 (`us-0702-decision-inbox`) does not provide a quote:

- `proposals` stores only `source_type` and `source_id`. Its design says "The proposal holds the reference only, never the quote".
- `ProposalView` has the reference and no quote.
- The only quote route, `GET /evidence/value`, is keyed by `recordTable`, `recordId` and `field`. It cannot read a `message`, `event`, `transcript` or `note` source.

A web-only change (issue `Touches: apps/web`) cannot show a quote. Options:

- **A (recommended):** change #169 so `proposals` has a NOT NULL, non-blank `evidence_quote` (copied by `createProposal` from the caller's evidence, same rule as `field_values.quote`) and `ProposalView` returns it. #170 then renders it as plain text. This is the smallest option, needs no new route and matches ADR-0004 (the quote is the evidence).
- **B:** add a source-read route, such as `GET /evidence/source?type=&id=`, in the evidence or capture capability. It adds a new read path over mail and transcript text and needs its own privacy review.
- **C:** drop the quote from #170 and show the summary and a source label only. This does not meet the issue text.

## 2. Filter by class and pending count (decision, not a blocker)

`GET /proposals` filters by `status` only, has no class filter and no count. Unless told otherwise, the page will:

- filter by action class in the browser over the loaded pages;
- show the header count as the number of `pending` rows from the first page, "99+" when the page is full, to avoid a new count route.

## 3. Dependency

`Depends on: #169` is the issue's line, but the change `us-0702-decision-inbox` says `Implements #169` and `Depends on: #166`. Please confirm #169 is the API issue for that change, and answer question 1 before it is built.
