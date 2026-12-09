## MODIFIED Requirements

### Requirement: CAP-52 Transient errors are retried with backoff
A resolver error that both `isPermanent` and `isHeld` reject SHALL be retried in the same run, up to 3 attempts with the configured backoff between them.

#### Scenario: CAP-52 two transient failures then success
- **GIVEN** a released item and a resolver that throws a transient error twice and then succeeds, with backoff `[0, 0]`
- **WHEN** `resolveItem` runs
- **THEN** the resolver was called 3 times and `resolve_state` is `resolved`
- Test file: `apps/api/src/capabilities/capture/resolve.db.test.ts`

## ADDED Requirements

### Requirement: DEC-26 A held resolution is attempted once per lease
A resolver error that `isHeld` accepts (and `isPermanent` rejects) SHALL end the attempt loop after that call with no backoff, leave `resolve_state` `pending`, set `resolve_error` to the error's class name without its message, and keep the claim, so `resolvePendingItems` MUST NOT call the resolver for that item again until its lease (5 minutes after `resolve_claimed_at`) has expired. The worker SHALL pass `isHeld` accepting `NotAdmittedError`.

#### Scenario: DEC-26 a refused item is attempted once per sweep, not three times
- **GIVEN** a released item, backoff `[60000, 60000]`, and a resolver that throws `NotAdmittedError` with a message containing `bad@x.test`
- **WHEN** `resolveItem` runs, then the sweep runs at once, then `resolve_claimed_at` is moved 6 minutes back, the resolver now succeeds and the sweep runs again
- **THEN** the first run returns without waiting for the backoff after one resolver call, the state is `pending` with `resolve_error` `NotAdmittedError` and no column contains `bad@x.test`; the immediate sweep does not call the resolver; the later sweep calls it once more and sets `resolved`
- Test file: `apps/api/src/capabilities/capture/resolve.db.test.ts`
