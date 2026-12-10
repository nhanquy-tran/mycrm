## ADDED Requirements

### Requirement: CAP-85 A fact whose source mail was removed keeps its value and says so
`listFactsPage` SHALL return, for an AI fact whose evidence row has `quote_removed_at`, `quote` null and `sourceRemoved` true with `object`, confidence, model and times unchanged, and `sourceRemoved` false for an AI fact with a quote; a person fact MUST NOT carry `sourceRemoved`. A quote removal MUST NOT change any `facts` row.

#### Scenario: CAP-85 a fact after its mail is purged keeps its value and reports source removed
- **GIVEN** contact C with an AI fact (`job title`, `Buyer`) whose evidence quotes mail `a@x.test:msg1`, an AI fact from mail `b@x.test:msg2` and a person fact, and `removeQuotesForSources` run for `a@x.test:msg1`
- **WHEN** `listFactsPage` runs for C
- **THEN** the first fact has `quote` null, `sourceRemoved` true and `object` `Buyer`, the second has its quote and `sourceRemoved` false, the person fact has no `sourceRemoved`, and the `facts` rows are unchanged (`recorded_at`, `retired_at`, `valid_to`) (test: `apps/api/src/capabilities/memory/facts-read.db.test.ts`)
