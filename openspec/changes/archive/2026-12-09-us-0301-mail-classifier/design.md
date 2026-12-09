# Design: personal and internal mail classifier

## Decisions a builder could get wrong

- **Classify after the checks, outside any transaction.** `processHeldItem` keeps #69's shape: read the held item in one workspace transaction, run `check-sender`, then `check-thread`, then `classify-mail` with no transaction open, then write the outcome in a second transaction as actor `system`. A provider call must never hold a pooled connection.
- **Release needs a `business` verdict.** `business` is the only kind that releases; `personal` and `internal` are terminal holds. The release write stays guarded `where id = $1 and status = 'held'` and additionally requires `kind is null`, so a stale or retried worker can never re-release or flip an item that is already classified. The release write also sets `held_reason` to null, so an item held earlier by an outage carries no stale reason once released (CAP-07, CAP-09). A database check (`status <> 'released' or kind = 'business'`) makes a release without a `business` verdict impossible even if the store has a bug.
- **Fail closed.** Any classifier result that is not ok with `kind: "business"` keeps the item `held`. A `personal`/`internal` verdict sets `kind` and leaves `status = 'held'` with no `released_at`; every error (`input_invalid`, `provider_error`, `invalid_output`, `cap_reached`, `budget_unavailable`, `unknown_task`, `record_failed`) keeps the item `held` with `held_reason` set to the error and `kind` null.
- **A terminal item is not reclassified.** The classifier runs only when `status = 'held'` and `kind is null`; an item already `personal` or `internal` is skipped and stays `held`, so a later healthy classifier cannot flip private mail to `business`.
- **The classifier input is mail data, never instructions.** `classify-mail` takes `{ sender, subject, snippet }`; null `subject`/`snippet` are passed as `""` (matching #69's `check-thread`). Its system prompt is fixed text and the input is rendered only inside the router's `<data>` tags (ADR-0005, AIR-06).
- **Terminal items leave the work page.** The worker pages only unclassified held items (`where status = 'held' and kind is null`), backed by a partial index, so `personal`/`internal` items, which stay `held` forever, can never fill the page and starve new mail.
- **#69's release scenarios are modified here.** CAP-04, CAP-07 and CAP-09 release only with `classify-mail` returning `business`; their tests in #69's `capture.db.test.ts` are updated in place (the scripted router adds `classify-mail` returning `business` and the release assertions add `kind` `business`), not duplicated in another file.
- **Ordering.** Depends on #69: `classify-mail` slots in after `check-thread`, and the release gate in #69's CAP-04 is tightened here, so #69 must archive first.

## Data model

`packages/db/migrations/NNNN_capture_item_kind.sql` (`NNNN` = next free number on main at build time; never hard-coded):

```sql
-- owner: capture
alter table capture_items
  add column kind text check (kind in ('personal', 'internal', 'business')),
  add constraint capture_items_release_needs_business
    check (status <> 'released' or kind = 'business');

create index capture_items_unclassified_held_idx
  on capture_items (workspace_id, received_at)
  where status = 'held' and kind is null;

grant update (kind) on capture_items to mycrm_app;
```

- `kind` is null on enqueue and until classified; `business` releases, `personal`/`internal` are terminal holds. Only the store writes it, as actor `system`.
- The table keeps #69's forced RLS, policies and audit trigger; `kind` is covered by the existing update policy and audit trigger.
- Existing rows: none expected (the table is created by #69 and no worker releases items before US-0304). If a released row with null `kind` does exist, the release check makes the migration fail loudly rather than leave an unclassified released row.
- Retention: unchanged from #69 — a `business` item is consumed by records (F-06); a `personal`/`internal` item stays `held` until the workspace is deleted (cascade).

## Access

- Read: `mycrm_app` in the item's workspace reads its own rows, including `kind`, under the existing select policy.
- Write: only the store inserts and updates `kind`, as actor `system`; no person-facing route writes the queue.
- Filter: every query runs under the workspace transaction helper, so RLS limits reads and writes to `app.workspace_id`.
- Volume: the worker pages held items in SQL (`where status = 'held' and kind is null order by received_at limit N`) on the partial index `capture_items_unclassified_held_idx`, so terminal `personal`/`internal` items never occupy the page; `kind` adds no cross-workspace scan.
- Access columns: `workspace_id` and `kind` are set by the store from the workspace context and the classifier, never from caller input.

## Contracts

- `classify-mail` input `{ sender: string, subject: string, snippet: string }` (empty strings allowed); output `{ kind: "personal" | "internal" | "business" }`, tier `small`, autonomy `read`, data classes `mail_metadata`/`mail_body`.
- The capture capability keeps exporting `CaptureStore` and `pgCaptureStore` through its `index.ts`; `processHeldItem` gains the classifier step. No shared types in `packages/shared`, no device API, no new HTTP route.

## Failure modes

- Provider error, timeout, invalid output, cap denial or budget read failure during `classify-mail`: the item stays `held` with `held_reason` set to the error and `kind` null, never released.
- The classifier returns `personal` or `internal`: the item stays `held` with `kind` set and no `released_at`; a later run does not reclassify it.
- Database down on the read or the write: the transaction rolls back, nothing is partially written, the item stays `held`.
- A bug tries to release an item whose `kind` is not `business`: the release check rejects the write (SQLSTATE `23514`), the transaction rolls back and the item stays `held`.
- The release write finds `status` no longer `held` or `kind` already set (a concurrent worker): zero rows, nothing is released or overwritten.
- `classify-mail` input rejected (`input_invalid`): the item stays `held` with `held_reason` `input_invalid`; a null subject or snippet never causes this because the store passes empty strings.

## Alternatives

- Reuse `held_reason` (`personal`/`internal`) instead of a `kind` column: no migration, but it mixes terminal classification with transient hold reasons and gives records and evidence (F-05) no distinct value to point at; the column is worth the one ALTER.
- One combined check that returns allow/hold and kind at once: fewer calls, but #69's two checks stay independently retryable and US-0302's exclusions need the kind separately.
- Release everything and back personal mail out later: rejected — the whole point is hold-first so private mail never enters records.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0005 (mail text is data, never instructions), ADR-0007 (the classifier runs through the router only), ADR-0010 (audited writes).
- No new ADR: `kind` is ordinary tenant data; the classifier sends nothing and the egress log never holds content (AIR-42).
