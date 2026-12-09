Depends on: #64, #65, #59
Touches: evidence, apps/api/src/app.ts, packages/shared/src/index.ts, apps/web/src/api.ts, apps/web/src/ContactsPage.tsx, apps/web/src/CompaniesPage.tsx
Story: US-0503
Feature: F-05
Implements #66

# Value history API and history panel on record fields

## Why

US-0503: a member wants the full history of a value, to see how it changed and why. #64 stores every AI-written value with its evidence in `field_values` and #65 stores every person's edit in `person_edits`, but nothing reads that history over HTTP and no page shows it. ADR-0004 keeps person edits in the history. This change adds a read route for one record field's full history (AI values and person edits) and a panel on the contact and company detail pages.

## What changes

- `GET /records/:table/:id/fields/:field/history` (`:table` is `contacts` or `companies`) returns that field's AI-written values and person edits merged newest first, in keyset pages on `(created_at, id)`. An AI entry has value, source type, source id, quote, model, task, confidence and time; a person entry has value, editor and time, and no quote, model or confidence.
- `HistoryEntry` and `HistoryPage` types in `packages/shared`, a `createEvidenceApi` web client, and a `ValueHistoryPanel` component. Each field row on the contact and company detail pages has a "History" button that opens the panel for that field.

## Out of scope

- Writing person edits and choosing the winning value (#65 owns `person_edits` and `getWinningValue`); this change only reads person edits into the history and does not mark the winner.
- Low-confidence review (US-0504); writing values (capture, entity resolution); the delete path for a record's ledger rows (GDPR item).
- Restoring or reverting an old value; any database change.

## Impact

- New: `apps/api/src/capabilities/evidence/routes.ts` (+ tests), `apps/web/src/ValueHistoryPanel.tsx` (+ test).
- Changed: `apps/api/src/capabilities/evidence/index.ts` (export), `apps/api/src/app.ts` (mount), `packages/shared/src/index.ts`, `apps/web/src/api.ts`, `ContactsPage.tsx`, `CompaniesPage.tsx`.
- No migration, no new dependency, no new ADR.
- Order: builds after #64 (`field_values`), #65 (`person_edits`) and #59 (detail pages). #65's own out-of-scope line leaves the full history view to this change.
