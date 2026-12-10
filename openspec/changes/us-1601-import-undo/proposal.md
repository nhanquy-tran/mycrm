Depends on: #295
Touches: import, apps/api/src/capabilities/import/index.ts, apps/api/src/capabilities/import/routes.ts, apps/api/src/capabilities/records/index.ts, apps/api/src/capabilities/evidence/index.ts, apps/api/src/capabilities/memory/index.ts, apps/api/src/capabilities/meetings/index.ts, apps/api/src/capabilities/customisation/index.ts, apps/api/src/capabilities/audit/index.ts
Story: US-1601
Feature: F-16
Implements #296

# Undo an import batch

## Why

An import that went wrong must be reversible without destroying work people did afterwards. Apply (#295) keeps the created record ids and previous values per row for this.

## What changes

- Migration: batch `undone_at`; row `undo_outcome`; narrow update grants for them (the `undone` status already exists from #295).
- `POST /import/batches/:id/undo` (admin only): `undoBatch` runs the whole undo in one transaction, within 7 days of the apply, for a `committed` or `partial` batch.
- `undoImportRows` in `records`: per applied row, deletes a created record or restores changed fields, unless kept (see design); returns the outcome per row.
- `recordsWithEvidence` in `evidence`, `recordsWithFacts` in `memory`, `dealsWithTranscripts` in `meetings`, `recordsWithCustomValues` in `customisation`: read-only exports that say which records have field evidence, memory facts, linked transcripts or custom values.
- `recordImportUndo` in `audit`: one audit event per undo.
- The answer lists what was undone and what was kept, with a reason.

## Out of scope

Undo of a batch older than 7 days, retrying a failed undo by chunks, redo, the web UI, undoing custom field values (never written by apply), restoring records a person deleted, an undo history list.
