Depends on: #73, #58, #96
Touches: entity-resolution, records, packages/db/migrations, apps/api/src/app.ts

# Merge suggestions with reason and match score

Story: US-0402
Feature: F-04
Implements #75

## Why

US-0402: when two contacts look like one person, a member sees a suggestion with the reason and a score and merges or rejects it in one click. Merges are class `merge` in ADR-0005, default `suggest`: nothing is merged until a person accepts.

## What changes

- Migration `NNNN_merge_suggestions.sql` (`NNNN` = next free number on main): table `merge_suggestions` (owner: entity-resolution), one row per unordered contact pair with `score`, `reason`, `status` (`pending` or `rejected`; `accepted` exists only inside the accept transaction, because the accepted row is deleted with the removed contact).
- `suggestMerges(pool, workspaceId)` scans contacts and inserts pending suggestions for pairs that `scoreContactPair` rates with a deterministic rule (no model): same email 95, same name and company 90, same name and business email domain 80, same phone 60. A pair already present in any status is never inserted again, so a rejected pair stays rejected.
- `mergeSuggestionRoutes(pool)`: `GET /merge-suggestions`, `POST /merge-suggestions/scan`, `POST /merge-suggestions/:id/accept`, `POST /merge-suggestions/:id/reject`.
- Accept keeps the older contact, moves the other contact's email identities and every record link to it (deals, tasks and notes from #58), and deletes the other; `mergeContacts` in `recordsWriter` (records owns the tables) does the contact side.
- `apps/api/src/app.ts` mounts the routes.

## Out of scope

- Any UI: the merge suggestions page (list, scan, accept or reject in one click) is #124, which depends on this change and #59. The issue lists #59 (records pages), but this change calls none of its code, so `Depends on` has #73 (`recordsWriter`, the resolver and its identities) and #58 (the `deals`, `tasks` and `notes` tables and `contacts_id_workspace_key` that accept and the table's foreign keys need) instead.
- Company merges; auto-merge at `do_and_tell` or `do_silently`; model-based matching.
- Copying values from the removed contact (the kept contact's values win; the removed row stays in the audit log); moving the removed contact's evidence rows. The removed contact's own values are not kept, so its `field_values` rows go with it: #96's evidence trigger on `contacts` deletes them when `mergeContacts` deletes the row (hence `Depends on: #96`, so no merge ever leaves orphaned evidence). Moved deals, tasks and notes keep their evidence (their ids do not change), and the kept contact's evidence is untouched.
- Undoing a merge.

## Impact

- New: `packages/db/migrations/NNNN_merge_suggestions.sql`, `apps/api/src/capabilities/entity-resolution/` files for scoring, scan and routes.
- Changed: `records/index.ts` (`mergeContacts`), `apps/api/src/app.ts` (one mount line). No shared-index edit.
