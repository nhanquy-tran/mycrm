# Design

## Decisions

- **Where `admit` is called.** Inside the workspace transaction that does the write, on the same client, so tenant and level come from one snapshot (#166: a missing or different tenant refuses `workspace_mismatch`). `applyAiValue` calls it after field validation and before the row lock; the resolver calls it before its first creating or filling write.
- **Actor `system`.** The resolver and `applyAiValue` are system jobs. `admit` gives a system actor the workspace level, so the defaults (`internal_write`, `record_create` = do_and_tell) run and an admin's `off` or `suggest` stops them.
- **`propose` is held.** No inbox exists yet (US-0702, #169 replaces this hold with a queued proposal), so `propose` and `refuse` both throw `NotAdmittedError(reason)` and write nothing.
- **A held item costs one attempt per lease.** `NotAdmittedError` is deterministic, so retrying it in the same run is wasted sleep (3 attempts with 1 s and 4 s backoff per item, up to 50 items a sweep against a 60 s tick). `pgCaptureStore` takes `isHeld(err)` next to `isPermanent`: when it accepts, `resolveItem` exits the loop after that one call, keeps `resolve_state` `pending`, sets `resolve_error` to the class name `NotAdmittedError` (never the message), and keeps the claim, so the sweep skips the item until `resolve_claimed_at` is 5 minutes old. The sweep orders `resolve_claimed_at nulls first`, so new items run before held ones. Transient errors keep the 3-attempt backoff and `retries_exhausted` (CAP-53); `isPermanent` is checked first. Raising the level later resolves the item on its next lease.
- **Fail closed.** `admit` never throws; a database failure comes back as refuse `unavailable`, which becomes `NotAdmittedError`.
- **No marker.** `ApplyAiValueOptions` is `{ client?: pg.PoolClient }`. A stray `admitted: true` from an untyped caller is ignored and cannot bypass.
- **Empty inputs.** Admission reads no mail field; a null subject, snippet or signature behaves as before.
- **No HTTP.** No route changes, so no new status codes.

## Lead decisions

- A held item is retried on the existing 5-minute lease with no growing backoff and no give-up. Cost is one `admit` read per held item per lease, bounded by the 50-item sweep cap; a held item never becomes `failed`, because raising the level must still resolve it. If held items pile up, a longer lease for held items is a later change.

## Access

- Read: `admit` reads `autonomy_settings` and `workspace_members` under the caller's tenant (RLS from #166).
- Write: none new; evidence and records are written by their owners as before.
- Filter: workspace RLS.
- Volume: at most 8 settings rows.
- Access columns: none added.

## Data model

None. No new table, column or stored data; the schema is unchanged.

## Contracts

- `ApplyAiValueOptions` loses `admitted` (callers are `resolveReleasedItem` and tests only).
- `NotAdmittedError` exported from `records/index.ts` with `reason: string` (a code from `admit`, never record or mail text).
- `records` and `entity-resolution` import `admit` only through `decisions/index.ts`.
- `CaptureStoreOptions` gains optional `isHeld`; without it behaviour is unchanged (existing callers and tests).

## Failure modes

- `admit` refuses or fails: nothing written, transaction rolled back, capture item stays `pending` with `resolve_error` `NotAdmittedError`, attempted once per lease.
- A transient resolver error: unchanged, 3 attempts with backoff, then `retries_exhausted` (CAP-52, CAP-53).
- Evidence insert, lock or column update fails: unchanged from #118.

## Alternatives

- Admit once in `resolveReleasedItem` only: rejected; `applyAiValue` has other future callers and must not be bypassable.
- Queue a proposal now: rejected; needs the inbox (US-0702).
- Mark a held item `failed` via `isPermanent`: rejected; raising the level could never resolve it.

## ADR impact

Follows ADR-0005 (one admission function), ADR-0004 and ADR-0010. No new or changed ADR.
