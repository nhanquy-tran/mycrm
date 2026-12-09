## ADDED Requirements

### Requirement: CAP-50 Resolution state is tenant data under forced RLS
`capture_items` SHALL carry `resolve_state` (`pending`, `resolved` or `failed`, default `pending`), `resolve_error` and `resolve_claimed_at`, readable and writable only within the item's workspace.

#### Scenario: CAP-50 another workspace and no workspace cannot see or change resolution state
- **GIVEN** a released item in workspace A, connected as `mycrm_app`
- **WHEN** acting as B it selects A's row and updates its `resolve_state` to `resolved`, and with no workspace set it selects all rows
- **THEN** B sees nothing, its update changes 0 rows, and the unset selection returns 0 rows

### Requirement: CAP-51 A released item is resolved once by the worker
When `processHeldItem` releases an item, it SHALL call the injected resolver once with the item's workspace id and item id, and on success set `resolve_state` to `resolved`.

#### Scenario: CAP-51 a released item is resolved and marked resolved
- **GIVEN** a held item whose checks and classifier allow release, and a resolver that succeeds
- **WHEN** `processHeldItem` runs
- **THEN** the item is `released`, the resolver was called once with that workspace id and item id, and `resolve_state` is `resolved`

### Requirement: CAP-52 Transient errors are retried with backoff
A resolver error that `isPermanent` rejects SHALL be retried in the same run, up to 3 attempts with the configured backoff between them.

#### Scenario: CAP-52 two transient failures then success
- **GIVEN** a released item and a resolver that throws a transient error twice and then succeeds, with backoff `[0, 0]`
- **WHEN** `resolveItem` runs
- **THEN** the resolver was called 3 times and `resolve_state` is `resolved`

### Requirement: CAP-53 Exhausted retries leave the item pending
When all attempts fail transiently, `resolveItem` MUST leave `resolve_state` `pending`, set `resolve_error` to `retries_exhausted`, and MUST NOT mark it `failed`; `resolvePendingItems` SHALL retry it once its lease (5 minutes after `resolve_claimed_at`) has expired.

#### Scenario: CAP-53 a transient outage is retried by a later sweep
- **GIVEN** a released item whose resolver throws a transient error on every call
- **WHEN** `resolveItem` runs, then the sweep runs at once, then `resolve_claimed_at` is moved 6 minutes back and the resolver now succeeds and the sweep runs again
- **THEN** after the first run the state is `pending` with `resolve_error` `retries_exhausted`; the immediate sweep does not call the resolver; the later sweep sets `resolved`

### Requirement: CAP-54 Permanent errors are marked on the item
A resolver error that `isPermanent` accepts SHALL set `resolve_state` to `failed` and `resolve_error` to the error's class name, with no retry, and MUST NOT store the error message.

#### Scenario: CAP-54 a permanent error is marked failed once, without mail text
- **GIVEN** a released item whose resolver throws `InvalidAddressError` with a message containing `bad@@x.test`
- **WHEN** `resolveItem` runs and then the sweep runs
- **THEN** the resolver was called once, `resolve_state` is `failed`, `resolve_error` is `InvalidAddressError`, and no column other than `sender` contains `bad@@x.test`

### Requirement: CAP-55 An item is never resolved twice
`resolveItem` MUST claim an item with a guarded update before calling the resolver, so concurrent runs call it once and a `resolved` or `failed` item is never resolved again.

#### Scenario: CAP-55 concurrent runs and reruns call the resolver once
- **GIVEN** a released pending item and a resolver that waits until released
- **WHEN** two `resolveItem` calls start together and then, after completion, `resolveItem` and the sweep run again
- **THEN** the resolver was called exactly once in total and `resolve_state` is `resolved`

### Requirement: CAP-56 A resolver failure never undoes the release
A resolver error or a failed outcome write SHALL NOT change `status` or `released_at`, and MUST NOT reject `processHeldItem`.

#### Scenario: CAP-56 the item stays released when the resolver fails
- **GIVEN** a held item that will be released, and a resolver that throws a transient error
- **WHEN** `processHeldItem` runs
- **THEN** it resolves without error, the item is `released` with `released_at` set, and `resolve_state` is `pending`

### Requirement: CAP-57 Only released items are resolved
`resolveItem` MUST NOT call the resolver for an item whose `status` is `held`, including `personal` and `internal` items.

#### Scenario: CAP-57 held and classified items never reach the resolver
- **GIVEN** a held item, a held item with `kind` `personal`, and a resolver spy
- **WHEN** `resolveItem` and the sweep run for both
- **THEN** the resolver was never called and both rows keep `resolve_state` `pending`

### Requirement: CAP-58 The sweep is bounded and fair
`resolvePendingItems` SHALL process at most `limit` (capped at 50) released pending items whose claim is null or expired, ordered by `resolve_claimed_at` nulls first, then `received_at`, then `id`, and a failure on one item MUST NOT stop the others.

#### Scenario: CAP-58 the sweep takes unclaimed items first and continues past a failure
- **GIVEN** three released pending items, one previously claimed 6 minutes ago, and a resolver that throws a permanent error for the first item it sees
- **WHEN** `resolvePendingItems` runs with limit 3
- **THEN** the unclaimed items are tried before the expired one, all three are attempted, one is `failed` and two are `resolved`

### Requirement: CAP-59 Without a resolver the store behaves as before
When no resolver is configured, `processHeldItem` SHALL release exactly as before and leave `resolve_state` `pending`.

#### Scenario: CAP-59 a store without a resolver releases and leaves resolution pending
- **GIVEN** a store built without a resolver and an item whose checks allow release
- **WHEN** `processHeldItem` runs
- **THEN** the item is `released` and `resolve_state` is `pending`
