## Purpose

Capture holds every incoming mail item in a per-workspace queue until its sender check, thread check and mail classifier all pass. Personal and internal mail is classified and held forever, so it never reaches records.

## ADDED Requirements

### Requirement: CAP-30 The mail classifier is a router task
The capture capability SHALL declare `classify-mail` through the AI router as a `small`, non-essential, `read`-autonomy task over data classes `mail_metadata` and `mail_body`, with input `{ sender, subject, snippet }` (strings, empty allowed) and output `{ kind: "personal" | "internal" | "business" }`.

#### Scenario: CAP-30 the task accepts the three kinds and rejects others
- **GIVEN** the capture task registered through the router
- **WHEN** its output validator checks `{ "kind": "personal" }`, `{ "kind": "internal" }`, `{ "kind": "business" }` and `{ "kind": "spam" }`
- **THEN** the first three pass and the fourth fails, and the registered name, tier and autonomy are `classify-mail`, `small` and `read`

### Requirement: CAP-31 A classified kind is stored and tenant-scoped
`capture_items` SHALL gain a nullable `kind` column whose value is `personal`, `internal` or `business`, set by the store when the classifier runs and enforced by a check constraint. The column MUST be readable and writable only within the item's workspace under the existing row-level security.

#### Scenario: CAP-31 another workspace cannot see or change kind
- **GIVEN** an item in workspace A classified `personal`, connected as `mycrm_app`
- **WHEN** acting as A it selects the row, acting as B it selects A's row and updates its `kind` to `business`, and with no workspace set it selects all rows
- **THEN** A sees `kind` `personal`; B sees nothing and its update changes 0 rows; and the unset selection returns 0 rows

### Requirement: CAP-32 Personal and internal mail never reaches records
When the classifier returns `personal` or `internal` after both checks pass, `processHeldItem` SHALL set `kind` to that value and leave the item `held` with no `released_at`, so it is never released into records.

#### Scenario: CAP-32 personal and internal mail never releases
- **GIVEN** two held items whose `check-sender` and `check-thread` return `allow`; `classify-mail` returns `personal` for the first and `internal` for the second
- **WHEN** `processHeldItem` runs for each
- **THEN** both stay `held` with `kind` `personal` and `internal`, neither has a `released_at`, and no item reaches status `released`

### Requirement: CAP-33 A classifier failure fails closed
If `classify-mail` fails for any reason other than a verdict, `processHeldItem` SHALL leave the item `held` with `kind` null and the error recorded in `held_reason`, and MUST NOT release it.

#### Scenario: CAP-33 a classifier outage, invalid output and cap denial stay held
- **GIVEN** three held items whose checks return `allow`, and a router scripted to return `provider_error`, `invalid_output` and `cap_reached` for `classify-mail`
- **WHEN** `processHeldItem` runs for each
- **THEN** all three stay `held` with `kind` null and `held_reason` equal to the error, and none has a `released_at`

### Requirement: CAP-34 A terminal item is not reclassified
A held item whose `kind` is `personal` or `internal` SHALL be skipped by `processHeldItem`: the classifier MUST NOT run again and the item MUST stay `held` with its `kind` unchanged.

#### Scenario: CAP-34 a terminal item is not reclassified
- **GIVEN** a held item in workspace A with `kind` `personal`, and a router whose `classify-mail` would return `business`
- **WHEN** `processHeldItem` runs again for the item
- **THEN** the item stays `held` with `kind` `personal`, the provider received no `classify-mail` call for it, and it has no `released_at`

## MODIFIED Requirements

### Requirement: CAP-04 An item is released only when both checks pass
`processHeldItem` SHALL run `check-sender`, `check-thread` and `classify-mail` for a held item and set its status to `released` with a `released_at`, both verdicts `allow` and `kind` `business` only when both checks return `allow` and `classify-mail` returns `business`. The database MUST reject a `released` row whose `kind` is not `business`.

#### Scenario: CAP-04 both checks allow releases the item
- **GIVEN** a held item in workspace A and a router whose `check-sender` and `check-thread` return `allow` and whose `classify-mail` returns `business`
- **WHEN** `processHeldItem` runs for the item
- **THEN** the row has status `released`, `released_at` set, `sender_verdict` and `thread_verdict` both `allow`, `kind` `business`, and the provider received the sender call, then the thread call, then the classify call in order; and an update setting another held item to `released` with `kind` null fails with SQLSTATE `23514`

### Requirement: CAP-07 A held item can be retried later
A held item whose `kind` is null SHALL stay eligible for `processHeldItem` and MUST be releasable on a later run when both checks return `allow` and `classify-mail` returns `business`, without creating a second queue row and without keeping a stale `held_reason`.

#### Scenario: CAP-07 an item held by an outage is released when the provider recovers
- **GIVEN** an item held by a `provider_error`, then a router that returns `allow` for both checks and `business` for `classify-mail`
- **WHEN** `processHeldItem` runs again for the item
- **THEN** the item becomes `released` with both verdicts `allow`, `kind` `business` and no `held_reason`, and there is still exactly one row for the source id

### Requirement: CAP-09 A mail with no subject or snippet can still be released
`processHeldItem` SHALL pass an empty string to `check-thread` and `classify-mail` for a null `subject` or `snippet`, and both input validators MUST accept empty strings, so a mail without a subject or snippet is classified rather than held forever.

#### Scenario: CAP-09 a held item with null subject and snippet is released when both checks allow
- **GIVEN** a held item in workspace A with `subject` and `snippet` both null, and a router whose `check-sender` and `check-thread` both return `allow` and whose `classify-mail` returns `business`
- **WHEN** `processHeldItem` runs for the item
- **THEN** the thread call and the classify call both received `subject` `""` and `snippet` `""`, and the row has status `released` with both verdicts `allow`, `kind` `business` and no `held_reason`
