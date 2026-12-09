## Decisions

- **State, not a new table.** `resolve_state` gains `extraction_skipped` and `expired`; `resolve_error` (at most 64 chars, already stored) holds the budget code. The retry sweep reads only `pending`, so skipped items never re-enter it.
- **Live path.** `ItemResolver` may return `{ extractionSkipped: code }`; `resolveReleasedItem` returns it when `extractMailFacts` answers `skipped` with `cap_reached` or `budget_unavailable`. `resolveItem` then settles `extraction_skipped` instead of `resolved`, guarded by `where resolve_state = 'pending'`. Every other skip code still resolves.
- **Capture owns the writes** (rule 9): `capture` exports `expireOldSkipped(workspaceId)`, `claimSkippedItems(workspaceId, limit)`, `settleSkippedItem(workspaceId, itemId, state, error)` and `releaseSkippedClaims(workspaceId, itemIds)`; the mailbox purge (owner `capture`) also sets `expired` on the account's released `extraction_skipped` items, in its own transaction. `entity-resolution` owns the loop `runExtractBackfillTick`, because it calls `resolveReleasedItem` (which re-resolves the participant, idempotent, to get the contact id, then runs `extractMailFacts` unchanged). `capture` cannot import `entity-resolution` (cycle), hence the split.
- **Claim.** `claimSkippedItems` takes `status = 'released'`, `resolve_state = 'extraction_skipped'`, `received_at >= now() - 30 days`, lease free (`resolve_claimed_at` null or older than 5 minutes), ordered `received_at, id`, limit min(N, 20), and sets `resolve_claimed_at = now()` in one guarded update. Items whose sender matches an address or domain exclusion rule (the shared SQL fragment that #313 exports from `search.ts`; this change depends on #313 and reuses it, it does not move the expressions itself) are settled `resolved` with `resolve_error = 'excluded'` in the same call and not returned.
- **Expiry.** `expireOldSkipped` sets `expired` where `extraction_skipped` and `received_at < now() - 30 days`; it is not counted against the 20.
- **Tick.** Per workspace (same target list as the resolve tick): expire, claim, then for each item call `resolveReleasedItem`. A budget-code result: leave `extraction_skipped`, call `releaseSkippedClaims` for that item and every claimed item not yet processed (lease null, so a reopened budget picks them up at once), and stop this workspace's batch. Success, or any other skip code (as live: `empty`, `input_invalid`, `invalid_output`, `not_admitted`): settle `resolved`, `resolve_error` null, guarded by `where resolve_state = 'extraction_skipped'`. A thrown extraction error: leave the item skipped with its lease in place (retried after 5 minutes), store only the error class name in `resolve_error`, continue with the next item. A row that is gone, or an item-not-released error (a held-row purge or exclusion between claim and extraction), needs nothing: leave it, no error loop.
- **Reopening needs no detector:** while closed the first `ai.run` answers `cap_reached` with no provider call, so a closed workspace costs one refused call per tick.
- **Facts are idempotent** (existing fact writes), so a repeat after a crash between write and settle adds no second fact.
- **No HTTP route is added**, so no status codes to define.
- Mail text stays out of logs, errors and `resolve_error`; `report` lines carry workspace id, item id and code only.

## Data model

- No new table. `capture_items` (owner `capture`, `workspace_id`, forced RLS, audit trigger and isolation fixture already exist) changes its `resolve_state` check to `('pending','resolved','failed','extraction_skipped','expired')`. Migration `NNNN_capture_extraction_skipped.sql` (next free number when built) drops the generated constraint `capture_items_resolve_state_check` (from `0030_capture_item_resolution.sql`) and re-adds it (no row data is touched; it contains `drop constraint`, so it waits for `migration-approved`) and adds a partial index `(workspace_id, received_at, id) where resolve_state = 'extraction_skipped'`. Grants are unchanged (`update (resolve_state, resolve_error, resolve_claimed_at)` exists).
- Existing rows hold old values and satisfy the new check. Retention is unchanged; `expired` and `resolved` items are never read again.

## Access

- Read: members of the item's workspace and the worker acting as the workspace; policy is the existing `app.workspace_id` RLS on `capture_items`.
- Write: only the `capture` store functions (owner), as the workspace's system actor; no user route writes these columns.
- Filter: every query runs inside the workspace context and RLS limits rows to it; claims also filter `status = 'released'`.
- Volume: a claim returns at most 20 rows; expiry and exclusion settling are single SQL updates, so no read passes 1000 rows.
- Access columns: `resolve_state`, `resolve_error` and `resolve_claimed_at` decide nothing a user sees; no user can edit them (no route, column grant to `mycrm_app` only).

## Wiring

- Forms: None (no form, no route).
- Navigation: None (worker job only).

## Contracts

- `resolveReleasedItem` returns the existing resolved result (contact, company, written values) extended with an optional `extractionSkipped` code (type `Resolved & { extractionSkipped?: string }`); callers that ignore it behave as before.
- `ItemResolver` widens from `Promise<void>` to `Promise<void | { extractionSkipped: string }>`; resolvers returning `void` behave as before (CAP-59 unchanged).
- The extract result type is unchanged. No shared type, device API or extension contract changes.

## Failure modes

- Budget closed or cost gate unreadable (`cap_reached`, `budget_unavailable`): fail closed, item stays `extraction_skipped`, no facts written.
- Provider or database error during extraction: item stays skipped, the lease holds it back 5 minutes, class name only is stored.
- Database error in expire, claim or settle: the tick reports the workspace and moves on; nothing is settled by guess.
- An exclusion added between claim and extraction is not re-checked before the model call; the one-tick window is accepted (#313 lists the same in-flight gap).
- Injection guard refusal (extract maps it to `invalid_output`): same as live, no facts, item `resolved`.

## Notes for the build

- `listRecentBusinessItems` in `capture/reader.ts` reads only `resolved` items, so budget-skipped mail does not count there until backfilled; accepted, since its consumers need the AI budget too.

## Alternatives

- A new `extraction_backlog` table: rejected, one more owned table with RLS and audit for state a column already holds.
- Backfill inside the retry sweep: rejected, it would mix a 30-day, budget-stopped batch with the retry sweep's fairness rules.

## ADR impact

Follows ADR-0004 (evidence rides on the existing write), ADR-0005 (admission unchanged), ADR-0007 (no SDK use outside the router), ADR-0010 (audit trigger on `capture_items`). No new or changed ADR.
