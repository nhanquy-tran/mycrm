# Design: capture queue

## Decisions a builder could get wrong

- **Classify outside the transaction.** A provider call must not hold a pooled connection open. `processHeldItem` reads the item in one workspace transaction, runs `check-sender` then `check-thread` with no transaction open, then writes the verdict in a second transaction with actor `system`. The release write guards `where id = $1 and status = 'held'`, so a re-run or a concurrent worker can never double-release.
- **Fail closed.** Only a router result that is ok with `verdict: "allow"` from both checks releases. A `hold` verdict and every error (`provider_error`, `invalid_output`, `cap_reached`, `budget_unavailable`, `unknown_task`, `record_failed`) keep the item `held` and set `held_reason` (`sender` or `thread` for a hold, else the error code). The checks are non-essential, so at the cap the gate denies them and the item stays held rather than being released free.
- **Stop at the first failure.** If the sender check is not `allow`, the thread check is not called.
- **Tasks live in the capture capability**, declared through the router (ADR-0007); no model SDK is imported outside `packages/ai`.

## Data model

`packages/db/migrations/NNNN_capture_items.sql` (`NNNN` = the next free number on main at build time; never hard-coded):

```sql
-- owner: capture
create table capture_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source_id text not null,
  sender text not null,
  subject text,
  snippet text,
  status text not null default 'held' check (status in ('held', 'released')),
  sender_verdict text check (sender_verdict in ('allow', 'hold')),
  thread_verdict text check (thread_verdict in ('allow', 'hold')),
  held_reason text,
  received_at timestamptz not null default now(),
  released_at timestamptz,
  unique (workspace_id, source_id)
);
```

- Tenant column `workspace_id`; the app connects as `mycrm_app`. `enable` and `force` RLS; select, insert and update policies using `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`. No delete policy: items are removed only by the workspace cascade.
- Grants to `mycrm_app`: select, insert, and `update (status, sender_verdict, thread_verdict, held_reason, released_at)`; `workspace_id`, `source_id`, `sender`, `subject`, `snippet` and `received_at` cannot change.
- `unique (workspace_id, source_id)` makes two concurrent captures of one message end with one row (CAP-08).
- ADR-0010 audit trigger `audit_row_change('id', 'workspace_id')`; the store passes actor `system` to the workspace helper so writes satisfy WSP-82 and the audit coverage test.
- Retention: a released item is consumed by records (F-06); a held item stays held until US-0301/US-0302 decides its terminal state, or the workspace is deleted (cascade). Existing rows: none.

## Access

- Read: `mycrm_app` in the item's workspace reads its own rows; the store reads the item inside the workspace transaction.
- Write: only the store (as actor `system`) inserts and updates; no person-facing route writes the queue.
- Filter: every query runs under the workspace transaction helper, so RLS limits reads and writes to `app.workspace_id`.
- Volume: the worker will page held items in SQL (`where status = 'held' order by received_at limit N`), never loading the whole queue into memory.
- Access columns: `workspace_id` is set by the store from the workspace context, never from caller input, and is not in the update grant.

## Contracts

- The `capture` capability exports `CaptureStore` and `pgCaptureStore` through its `index.ts` for the worker (US-0304). No shared types in `packages/shared` and no device API in this change.
- `check-sender` input `{ sender }`; `check-thread` input `{ subject, snippet }`; both output `{ verdict: "allow" | "hold" }`, using the router's small tier and the `mail_metadata`/`mail_body` data classes.

## Failure modes

- Provider error, timeout, invalid output, cap denial or budget read failure: the item stays `held` with the error recorded, never released (CAP-06).
- Database down on the read or on the verdict write: the transaction rolls back, nothing is partially written, and the item stays `held`.
- Both checks pass but the release update finds `status` no longer `held` (a concurrent change): zero rows, nothing is released.

## Alternatives

- One combined classifier call instead of two checks: simpler, but the story names two checks and US-0301/US-0302 build on each verdict separately; two tasks keep them independently retryable.
- Release mail straight into records and back it out on failure: rejected, the point of the queue is hold-first.
- Run checks synchronously as mail arrives: rejected, capture is async; the queue decouples ingestion from classification.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0005 (mail text is data, never instructions; the checks are read-only and never send), ADR-0007 (checks run through the router), ADR-0010 (audited writes).
- No new ADR: `capture_items` is ordinary tenant data; the stored `source_id` is a provider message id, not a secret.
