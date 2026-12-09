Depends on: #64, #59
Touches: evidence, apps/api/src/app.ts, packages/shared/src/index.ts, apps/web/src/api.ts, apps/web/src/ContactsPage.tsx, apps/web/src/CompaniesPage.tsx
Story: US-0503
Feature: F-05
Implements #66

# Value history API and history panel on record fields

## Why

US-0503: a member wants the full history of a value, to see how it changed and why. #64 stores every AI-written value with its evidence, but nothing reads that history over HTTP and no page shows it. This change adds a read route for one record field's history and a panel on the contact and company detail pages.

## What changes

- `GET /records/:table/:id/fields/:field/history` (`:table` is `contacts` or `companies`) returns that field's AI-written values newest first, each with value, source type, source id, quote, model, task, confidence and time, in keyset pages on `(created_at, id)`.
- `HistoryEntry` and `HistoryPage` types in `packages/shared`, a `createEvidenceApi` web client, and a `ValueHistoryPanel` component. Each field row on the contact and company detail pages has a "History" button that opens the panel for that field.

## Out of scope

- Person edits in the history and the winning value (US-0502): entries here are AI values only (`kind: "ai"`); US-0502 adds person entries to the same list.
- Low-confidence review (US-0504); writing values (capture, entity resolution); the delete path for a record's ledger rows (GDPR item).
- Restoring or reverting an old value; any database change.

## Impact

- New: `apps/api/src/capabilities/evidence/routes.ts` (+ tests), `apps/web/src/ValueHistoryPanel.tsx` (+ test).
- Changed: `apps/api/src/capabilities/evidence/index.ts` (export), `apps/api/src/app.ts` (mount), `packages/shared/src/index.ts`, `apps/web/src/api.ts`, `ContactsPage.tsx`, `CompaniesPage.tsx`.
- No migration, no new dependency, no new ADR.
