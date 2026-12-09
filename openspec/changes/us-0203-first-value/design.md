# Design: first-value view

## Decisions a builder could get wrong

- **No new stored data.** The view is computed per request from `deals`, `contacts`, `companies`, `pipeline_stages` and #77's `onboarding_backfills`; no migration, no cache. `#73` is not in `Depends on`: this change calls no entity-resolution code, it shows whatever contacts exist.
- **Module boundary.** Records owns the deal and contact tables, so the query lives in `records` as `listFirstValue(client)` and is exported from its `index.ts`; onboarding calls it inside a workspace transaction and never reads those tables. The backfill start time and status come from onboarding's own `onboarding_backfills` row for the caller's active connection (`activeConnection` from #77).
- **Active deal:** `updated_at` within the last 90 days (the backfill window), newest `updated_at` first, tie-break `id`; limit 10. Each carries stage name, company name and amount (a decimal string or null).
- **Key contact:** ranked by the number of active deals linking them (`deal_count` desc), then `created_at` desc, then `id`; limit 10. A contact with no deals still qualifies, so mail-derived contacts show before any deal exists. Both lists aggregate and limit in SQL.
- **Empty fields:** full name is `first_name`, plus a space and `last_name` when that is non-blank (the schema requires a non-blank `first_name`, so there is no no-name fallback); email and company name are null when unset. A deal without stage, company or amount, including one whose stage or company was deleted (`on delete set null`), returns null for those, never an error.
- **Time.** Elapsed seconds = floor(now - started_at) with now passed in from the request clock, never below 0. Ready is true when either list is non-empty. Within target is ready and elapsed seconds at most 900. With no job row elapsed seconds is null and within target false. The "Ready" line says "since you connected", because elapsed time runs to the request, not to the first record.
- **HTTP answers.** `GET /onboarding/first-value`: no session 401; no active connection 404 `not_connected`; database failure 503 `unavailable`. No body, id or cursor is read, so no 400 path. Lists are bounded at 10, so no keyset pagination.
- **Backfill status in the view.** The view carries the job's `status` (`running` or `done`) as backfill status, read from the same `onboarding_backfills` row in the same workspace transaction as the start time; null when there is no job. The panel makes one call per tick to `GET /onboarding/first-value` only and never calls `BackfillPanel`'s client, so #77's `no_backfill` and its 503 do not reach this panel.
- **Panel.** Polls every 5 s while the view is not ready or backfill status is `running`; stops when ready and backfill status is `done` or null. Its loop is independent of `BackfillPanel`'s. Any failed call shows the ONB-38 alert and stops polling until Retry.

## Data model

None. No table, column, grant or migration; reads go through existing forced RLS on `workspace_id` as `mycrm_app`.

## Contracts

- `packages/shared`: one view type with ready, elapsed seconds (nullable), within target, backfill status (`running`, `done` or null), up to 10 deals (id, name, stage name, company name, amount as decimal string, updated time; null where unset) and up to 10 contacts (id, full name, email, company name, deal count).
- The web onboarding client gains one read method. No device API change.

## Failure modes

- Records read or backfill read fails: 503 `unavailable`, nothing partial returned; the panel shows an alert with Retry and keeps the lists already shown.
- No connection: 404, panel renders nothing. Fails closed: another workspace's rows are never returned (RLS plus context).

## Alternatives

- Store a first-value timestamp when the first record appears: rejected, it needs a table and a writer for a number the live view already shows.
- Rank contacts by mail volume: rejected, it needs capture data across capabilities; deal links and recency need only `records`.

## ADR impact

Follows ADR-0001 (tenant RLS) and rule 9 (records read through its `index.ts`). No new ADR: nothing is stored or logged.

## Wiring

- Forms: None. `FirstValuePanel` (`apps/web/src/FirstValuePanel.tsx`, onboarding client as a prop) calls `GET /api/onboarding/first-value` on mount and every 5 s while not ready or backfill status is `running`. Success shows "Active deals" and "Key contacts" lists (`.page`, `.muted`), "Ready, N minutes since you connected" when `withinTarget`, and "Nothing yet; we are still reading your mail" when not ready. `unavailable` shows `.alert` with a Retry `.button`; `not_connected` renders nothing.
- Navigation: rendered inside #116's `ConnectionsPage` below #77's `BackfillPanel`; no new route or link, and `Root.tsx` passes the client the way it passes #77's.

## Access

- Read: a member reads only their workspace's deals and contacts (RLS on `workspace_id`) and their own backfill row (`workspace_id` and `user_id`).
- Write: none.
- Filter: the workspace transaction sets `app.workspace_id` and `app.user_id`; the backfill read also filters on the active connection id.
- Volume: each list is limited to 10 in SQL with the deal count aggregated there; no read passes 1000 rows.
- Access columns: none changed.
