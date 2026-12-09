# Design: capture queue

## Decisions a builder could get wrong

- **Classify outside the transaction.** A provider call must not hold a pooled connection open. `processHeldItem` reads the item in one workspace transaction, runs `check-sender` then `check-thread` with no transaction open, then writes the verdict in a second transaction with actor `system`. Both verdict writes, the release and the hold, guard `where id = $1 and status = 'held'`, so a re-run or a stale concurrent worker can never double-release, nor write `held_reason` or verdicts onto an already released row.
- **Fail closed.** Only a router result that is ok with `verdict: "allow"` from both checks releases. A `hold` verdict and every error (`input_invalid`, `provider_error`, `invalid_output`, `cap_reached`, `budget_unavailable`, `unknown_task`, `record_failed`) keep the item `held` and set `held_reason` (`sender` or `thread` for a hold, else the error code). The checks are non-essential, so at the cap the gate denies them and the item stays held rather than being released free.
- **Missing subject or snippet is not an error.** `subject` and `snippet` are nullable; `processHeldItem` passes `subject ?? ""` and `snippet ?? ""` to `check-thread`, and the `check-thread` input validator accepts empty strings (it rejects only non-strings). So a mail with no subject or snippet is classified and can be released (CAP-09); `input_invalid` stays a recorded `held_reason` for genuinely malformed input.
- **Idempotent enqueue.** `insertHeldItem` uses `insert ... on conflict (workspace_id, source_id) do nothing`: a repeat capture of the same message (US-0304 retries syncs) does not throw and leaves the existing row, its status and its verdicts unchanged (CAP-08).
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
- `check-sender` input `{ sender }`; `check-thread` input `{ subject: string, snippet: string }` (empty strings allowed; the store maps null to `""`); both output `{ verdict: "allow" | "hold" }`, using the router's small tier and the `mail_metadata`/`mail_body` data classes.

## Failure modes

- Provider error, timeout, invalid output, cap denial or budget read failure: the item stays `held` with the error recorded, never released (CAP-06).
- Database down on the read or on the verdict write: the transaction rolls back, nothing is partially written, and the item stays `held`.
- Both checks pass but the release update finds `status` no longer `held` (a concurrent change): zero rows, nothing is released.
- A hold or error write finds `status` no longer `held` (another worker released it): zero rows, the released row keeps its verdicts and no `held_reason` is written.
- `check-thread` input rejected by its validator (`input_invalid`): the item stays `held` with `held_reason` `input_invalid`; a null subject or snippet never causes this because the store passes empty strings.
- A repeat `insertHeldItem` for an existing `(workspace_id, source_id)`: `on conflict do nothing`, no error, the existing row is unchanged.

## Alternatives

- One combined classifier call instead of two checks: simpler, but the story names two checks and US-0301/US-0302 build on each verdict separately; two tasks keep them independently retryable.
- Release mail straight into records and back it out on failure: rejected, the point of the queue is hold-first.
- Run checks synchronously as mail arrives: rejected, capture is async; the queue decouples ingestion from classification.

## ADR impact

- Follows ADR-0001 (tenant RLS), ADR-0005 (mail text is data, never instructions; the checks are read-only and never send), ADR-0007 (checks run through the router), ADR-0010 (audited writes).
- No new ADR: `capture_items` is ordinary tenant data; the stored `source_id` is a provider message id, not a secret.
