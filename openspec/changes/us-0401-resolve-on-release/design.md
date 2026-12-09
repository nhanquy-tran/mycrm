# Design: resolve on release

## Decisions a builder could get wrong

- **Injected resolver, no import of entity-resolution.** #76's entity-resolution imports `captureReader` from capture, so capture importing entity-resolution would be a cycle. `pgCaptureStore` receives `resolver` and `isPermanent` as options; the worker wires `resolveReleasedItem` (called with `(pool, { workspaceId, itemId })`) and a predicate that is true for the resolver's invalid-address, not-found and not-released errors. With no resolver, the store behaves as before.
- **Claim before call: never twice.** `resolveItem(workspaceId, sourceId)` first runs `update capture_items set resolve_claimed_at = now() where status = 'released' and resolve_state = 'pending' and (resolve_claimed_at is null or resolve_claimed_at < now() - interval '5 minutes') returning id`. No row returned means another run holds it or it is done: return without calling the resolver. The final write is guarded `where id = $1 and resolve_state = 'pending'`. #76's resolver is also idempotent, so a lease that expires mid-run cannot duplicate a record. Claim, resolve and outcome are three short workspace transactions as actor `system`; the resolver never runs inside one.
- **Retries.** A transient error (anything `isPermanent` rejects) is retried in the same run up to 3 attempts with delays of 1 s then 4 s (`backoffMs` option, so tests use 0). If all fail, the item stays `pending`, keeps `resolve_claimed_at`, and `resolve_error` is set to `retries_exhausted`; the 5 minute lease is the backoff across runs, and `resolvePendingItems` retries it after that. No attempt cap across runs: a transient outage must never turn into a permanent failure.
- **Permanent failure.** `isPermanent` true: `resolve_state = 'failed'`, `resolve_error` = the error's class name, no retry. The item stays `released`.
- **No mail text stored.** `resolve_error` is only a class name or `retries_exhausted`; error messages (which may hold an address) are never stored or logged.
- **Release stands.** A resolver error never undoes the release or rejects `processHeldItem`; the item stays `released` and `resolve_state` says what happened. Only `status = 'released'` items are resolved: held, personal and internal items never reach records (rule 7).
- **Sweep.** `resolvePendingItems(workspaceId, limit)` selects released, `pending`, unclaimed-or-lease-expired items ordered by `resolve_claimed_at nulls first, received_at, id`, limit at most 50, and calls `resolveItem` for each; a failure on one item does not stop the rest. The worker iterates workspaces with the same target list as #72's sync.
- **Existing rows.** Items released before this change get `resolve_state = 'pending'` from the column default and are resolved by the sweep (resolving is idempotent).
- **Ordering.** Needs #76 (resolver), #71 (release needs `business`, so only business mail is resolved) and #72 (which runs `processHeldItem` and edits `main.ts`).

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

`pgCaptureStore(pool, ai, options?: { resolver?: ItemResolver; isPermanent?: (err: unknown) => boolean; backoffMs?: number[] })`; `CaptureStore` gains `resolveItem` and `resolvePendingItems`. Additive; no shared type, route or extension change.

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
