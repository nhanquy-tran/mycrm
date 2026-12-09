# Design: resolve on release

## Decisions a builder could get wrong

- **Injected resolver, no import of entity-resolution.** #76's entity-resolution imports its capture reader from capture, so capture importing entity-resolution would be a cycle. `pgCaptureStore` receives `resolver` and `isPermanent` as options. #76's resolver takes `(pool, { workspaceId, itemId })`; the worker adapts it into the closure `(workspaceId, itemId) => resolver(pool, { workspaceId, itemId })`, so the store never receives the pool or the resolver's argument shape. The worker's predicate is true for #76's three permanent error classes (invalid address, item not found, item not released) and false for anything else. With no resolver, the store behaves as before.
- **Claim before call: never twice.** `resolveItem(workspaceId, sourceId)` first runs `update capture_items set resolve_claimed_at = now() where workspace_id = $1 and source_id = $2 and status = 'released' and resolve_state = 'pending' and (resolve_claimed_at is null or resolve_claimed_at < now() - interval '5 minutes') returning id`. No row returned means another run holds it or it is done: return without calling the resolver. The returned `id` is the item id passed to the resolver. The final write is guarded `where id = $1 and resolve_state = 'pending'`. #76's resolver is also idempotent, so a lease that expires mid-run cannot duplicate a record. Claim, resolve and outcome are three short workspace transactions as actor `system`; the resolver never runs inside one.
- **Retries.** A transient error (anything `isPermanent` rejects) is retried in the same run up to 3 attempts with delays of 1 s then 4 s (`backoffMs` option, so tests use 0). If all fail, the item stays `pending`, keeps `resolve_claimed_at`, and `resolve_error` is set to `retries_exhausted`; the 5 minute lease is the backoff across runs, and `resolvePendingItems` retries it after that. No attempt cap across runs: a transient outage must never turn into a permanent failure.
- **Permanent failure.** `isPermanent` true: `resolve_state = 'failed'`, `resolve_error` = the error's class name, no retry. The item stays `released`.
- **No mail text stored.** `resolve_error` is only a class name or `retries_exhausted`; error messages (which may hold an address) are never stored or logged.
- **Release stands.** A resolver error never undoes the release or rejects `processHeldItem`; the item stays `released` and `resolve_state` says what happened. Only `status = 'released'` items are resolved: held, personal and internal items never reach records (rule 7).
- **Sweep.** `resolvePendingItems(workspaceId, limit)` selects released, `pending`, unclaimed-or-lease-expired items ordered by `resolve_claimed_at nulls first, received_at, id`, limit at most 50, and calls `resolveItem` for each; a failure on one item does not stop the rest. The worker takes the distinct workspace ids from #72's sync target list (one sweep per workspace, not per account). Accepted gap: a workspace with no active connection is not in that list, so its released items still `pending` (only those whose inline resolve failed transiently) wait until it reconnects; they are not lost, and a cross-workspace listing would need a new definer function for little gain at MVP scale.
- **Existing rows.** Items released before this change get `resolve_state = 'pending'` from the column default and are resolved by the sweep (resolving is idempotent).
- **Ordering.** Needs #76 (resolver and its error classes), #71 (release needs `business`, so only business mail is resolved) and #72 (worker tick, sync target list, the `./capture` export and the worker's dependency on `@mycrm/api`). #72 does not run the release step: it leaves processing held items out and gives its store a router stand-in that always rejects. No open change runs the release step in the worker (see the proposal's Known gap); this change resolves whatever is released, by whichever caller, and needs nothing from that job to build or test.
- **Import path.** The worker imports the resolver and its error classes through a new `apps/api/package.json` export `"./entity-resolution": "./src/capabilities/entity-resolution/index.ts"`, beside #72's `./capture`. It is the same deliberate boundary exception #72 records (an app importing another app's capability, only through its `index.ts`). #72 and #77 also add `exports` entries; whichever lands later resolves a one-line merge.

## Data model

```sql
-- owner: capture
alter table capture_items
  add column resolve_state text not null default 'pending' check (resolve_state in ('pending', 'resolved', 'failed')),
  add column resolve_error text check (length(resolve_error) <= 64),
  add column resolve_claimed_at timestamptz;
create index capture_items_resolve_pending_idx on capture_items (workspace_id, resolve_claimed_at nulls first, received_at, id)
  where status = 'released' and resolve_state = 'pending';
grant update (resolve_state, resolve_error, resolve_claimed_at) on capture_items to mycrm_app;
```

No new table: `capture_items` keeps `workspace_id`, forced RLS, owner capture and its audit trigger; the isolation fixture already covers it. Retention is the item's. The columns hold flags, a timestamp and an error name, not identifiers, so no new ADR.

## Access

- Read: only through the store; RLS on `workspace_id`.
- Write: the store as actor `system`, the only writer of the three columns.
- Filter: every query runs in the workspace scope; `workspace_id` comes from the context.
- Volume: at most 50 rows per sweep, on the partial index; no aggregate.
- Access columns: none are user-editable; no route exposes them.

## Wiring

Forms: None.
Navigation: None.

## Contracts

`pgCaptureStore(pool, ai, options?: { resolver?: ItemResolver; isPermanent?: (err: unknown) => boolean; backoffMs?: number[] })`; `CaptureStore` gains `resolveItem` and `resolvePendingItems`. Additive; no shared type or route. `apps/api/package.json` `exports` gains `./entity-resolution` (the worker's import of #76's resolver and error classes); the api's own entry and other capabilities stay private. No other package change: #72 already adds `@mycrm/api` to the worker.

## Failure modes

- Resolver transient failure: retried, then left `pending` with `retries_exhausted`; never marked failed.
- Resolver permanent failure: `failed` with the error name.
- Database failure on claim or outcome write: thrown from `resolveItem`; `processHeldItem` catches it so the release stands, and the sweep retries. A crash after resolve but before the outcome write leaves the lease; the retry resolves again idempotently.
- No HTTP route, so no status codes apply. Null subject or snippet do not matter: the resolver reads the item itself.

## Alternatives

- Capture imports and calls entity-resolution directly: simpler wiring but an import cycle with #76; rejected.
- A separate job table or queue: more moving parts for one flag per item; rejected.
- Resolve inside the release transaction: holds a connection during the resolver and rolls back the release on a resolver error; rejected.

## ADR impact

Follows ADR-0004 (resolver writes evidence), ADR-0005 (system actor; no send), ADR-0010 (audit trigger on `capture_items`), rule 7 (fail closed). No new ADR.
