Depends on: #75
Touches: entity-resolution, apps/web/src/Root.tsx, apps/web/src/WorkspaceHeader.tsx, apps/web/src/api.ts, apps/web/src/api.test.ts, apps/web/src/Root.test.tsx, apps/web/src/MergeSuggestionsPage.tsx, apps/web/src/MergeSuggestionsPage.test.tsx

# Merge suggestions page: list, scan, accept or reject in one click

Story: US-0402
Feature: F-04
Implements #124

## Why

US-0402: a member sees merge suggestions with the reason and match score and decides in one click. #75 (spec PR #112) built the API only. This change adds the page that lists suggestions, starts a scan, and accepts or rejects each one.

## What changes

- `createMergeSuggestionsApi` in `apps/web/src/api.ts`: list, scan, accept and reject calls against `/api/merge-suggestions`, mapping each status to a result and never throwing.
- `MergeSuggestionsPage` at `/merge-suggestions`: pending suggestions with both contacts, the reason, the score and which contact is kept; a "Scan for duplicates" button; merge and reject buttons per row; "Load more".
- `Root` mounts the page; the header gets a "Merge suggestions" link.

## Out of scope

- Any API change (all of it is #75); a rejected-suggestions view (the API supports `status=rejected`, the page does not call it); undo; editing either contact; auto-merge.
- Depends on #75 only. The issue also lists #59; its records client is not reused here, so order against it does not matter.

## Impact

- New: `apps/web/src/MergeSuggestionsPage.tsx` and its test.
- Changed: `apps/web/src/api.ts`, `apps/web/src/Root.tsx`, `apps/web/src/WorkspaceHeader.tsx` and their tests. No new CSS, no shared-index edit, no migration.
