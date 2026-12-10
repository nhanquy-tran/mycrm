## Decisions
- **Minute column.** `alter table field_values add column start_seconds integer check (start_seconds >= 0)`; existing rows stay null; no grant, policy or index change. A transcript segment's start is `double precision` (`0045_transcripts.sql:27`); the writer stores `floor(start_seconds)` so the popover minute matches the segment. The store's insert takes an optional start second (mail passes none); the value view and the history query select it, and the routes map it to `startSeconds`.
- **Proposal quotes on transcript delete.** A new `security definer` function `decisions_remove_transcript_proposal_quotes()` (`-- owner: decisions`, `set search_path = ''`, `revoke all ... from public`, not executable by `mycrm_app`) runs as an `after delete` row trigger on `transcripts`, next to the unchanged `evidence_delete_for_source` (MTG-21). For `workspace_id = old.workspace_id and source_type = 'transcript' and source_id = old.id::text` it runs the two statements of the decisions function from #287: `evidence_quote = null, quote_removed_at = now()` where the quote is not null, and `status = 'rejected', decided_by = null, decided_at = now(), reject_reason = 'source-removed'` where `status = 'pending'`. Both are idempotent and set-based (no per-row loop, no 1000-row read).
- **Guard.** `proposals_guard_transition` raises 23514 for any change of `evidence_quote` or `payload` (`0034_proposals.sql:50-57`). This change does not replace it: it relies on the version from #287, which allows exactly those two updates when `current_user <> 'mycrm_app'`; the definer function runs as its owner, so the transcript delete passes the guard. Any other change (for example `payload`, or a non-null quote) still raises 23514. #314 may replace the guard again; this change adds no guard of its own, so whichever version is newest applies.
- **Fail closed.** The function first raises 42501 unless `rolsuper or rolbypassrls` holds for `current_user` in `pg_catalog.pg_roles` (as `evidence_delete_for_source`). Any error, including a 23514 from the guard, aborts the transcript delete: the transcript, its segments, its evidence and the proposal quotes stay, and the delete route answers its existing 503.
- **No transcript text in payloads.** A proposal citing a transcript stores, per fact, the transcript id and the segment start second, never segment text; the approval handler (part b) rebuilds the quote from the transcript under a `for share` lock and writes nothing if the transcript or segment is gone. So nulling `evidence_quote` removes the only transcript text a proposal holds.
- **Privacy.** The audit rows of these updates carry ids and changed column names only (existing audit trigger); no quote is logged.

## Data model
- `field_values.start_seconds integer null check (start_seconds >= 0)`, owner evidence; RLS, force RLS, audit trigger and grants unchanged; retention as the row.
- `proposals`: no column change (`quote_removed_at` and the nullable quote come from #287). New trigger on `transcripts` (owner meetings) whose function is owned by decisions; meetings gains no write path to `proposals`. No new table, no drop, no retype.

## Contracts
- Shared `FieldEvidenceView` and the `ai` entry of `HistoryEntry` gain `startSeconds: number | null`. Additive; the web and installed clients ignore unknown fields. No new route.

## Failure modes
- Function owner without bypass (42501), a guard refusal (23514) or any database error: the transcript delete rolls back and the route answers 503; nothing is half removed.
- No proposal cites the transcript, or a workspace delete cascade already removed the proposals: 0 rows, no error.
- Negative start second: the insert fails with 23514 and nothing is stored.

## Alternatives
- Replace `evidence_delete_for_source` to also update proposals: rejected, `proposals` is owned by decisions and only its owner writes to it.
- A placeholder string such as `transcript deleted`: rejected by the owner (#287: text is deleted, not redacted).
- Deleting pending proposals: rejected, `proposals` has no delete path; rejecting with `source-removed` matches #287.
- The meetings delete route calling the decisions export in TypeScript: rejected, a trigger also covers workspace purges and every other delete path in the same transaction.

## ADR impact
- Follows ADR-0004 (as amended by #287: a quote may be deleted with its source), ADR-0005 and ADR-0013. Extends ADR-0013 (quotes copied into proposals are deleted with the transcript; `memory_facts` quotes follow in part b); text in NOTES.md. No new ADR.

## Access
- Read: members and viewers read `startSeconds` through the evidence routes; RLS on `workspace_id`.
- Write: `start_seconds` is set at insert only (`field_values` has no update grant); proposal quotes change only through the definer trigger function.
- Filter: the function filters on `old.workspace_id`; other workspaces and other source types are untouched.
- Volume: one set-based statement per update; no read of all proposals.
- Access columns: `start_seconds` is set at insert only; `evidence_quote`, `quote_removed_at`, `status`, `decided_at` and `reject_reason` of a transcript proposal change only through the definer trigger function on transcript delete.
