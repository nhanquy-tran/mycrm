# Design

## Decisions

- **Where `admit` is called.** Inside the workspace transaction that does the write, on the same client, so tenant and level come from one snapshot (#166: a missing or different tenant refuses `workspace_mismatch`). `applyAiValue` calls it after field validation and before the row lock; the resolver calls it before its first creating or filling write.
- **Actor `system`.** The resolver and `applyAiValue` are system jobs. `admit` gives a system actor the workspace level, so the defaults (`internal_write`, `record_create` = do_and_tell) run and an admin's `off` or `suggest` stops them.
- **`propose` is held.** No inbox exists yet (US-0702), so `propose` and `refuse` both throw `NotAdmittedError(reason)` and write nothing. `NotAdmittedError` is not in the worker's `isPermanent` list: the capture item stays `pending` and is retried on later ticks, so raising the level later resolves it. `resolve_error` records the class name, not mail text.
- **Fail closed.** `admit` never throws; a database failure comes back as refuse `unavailable`, which becomes `NotAdmittedError`.
- **No marker.** `ApplyAiValueOptions` is `{ client?: pg.PoolClient }`. A stray `admitted: true` from an untyped caller is ignored and cannot bypass.
- **Empty inputs.** Admission reads no mail field; a null subject, snippet or signature behaves as before.
- **No HTTP.** No route changes, so no new status codes.

## Access

- Read: `admit` reads `autonomy_settings` and `workspace_members` under the caller's tenant (RLS from #166).
- Write: none new; evidence and records are written by their owners as before.
- Filter: workspace RLS.
- Volume: at most 8 settings rows.
- Access columns: none added.

## Data model

None. No table, migration or stored data.

## Contracts

- `ApplyAiValueOptions` loses `admitted` (callers are `resolveReleasedItem` and tests only).
- `NotAdmittedError` exported from `records/index.ts` with `reason: string` (a code from `admit`, never record or mail text).
- `records` and `entity-resolution` import `admit` only through `decisions/index.ts`.

## Failure modes

- `admit` refuses or fails: nothing written, transaction rolled back, capture item stays pending.
- Evidence insert, lock or column update fails: unchanged from #118.

## Alternatives

- Admit once in `resolveReleasedItem` only: rejected; `applyAiValue` has other future callers and must not be bypassable.
- Queue a proposal now: rejected; needs the inbox (US-0702).

## ADR impact

Follows ADR-0005 (one admission function), ADR-0004 and ADR-0010. No new or changed ADR.
