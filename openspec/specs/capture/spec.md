# capture Specification

## Purpose
Capture holds every incoming mail item in a per-workspace queue until its sender check and thread check both pass, so a classifier that fails or refuses a message never lets it reach records.

## Requirements

### Requirement: CAP-01 The capture queue is tenant data under forced RLS
The `capture_items` table SHALL carry `workspace_id`, have row-level security enabled and forced for `mycrm_app`, and be readable and writable only within the current workspace. A row from another workspace MUST be invisible and unchangeable, and with no workspace set nothing MUST be visible.

#### Scenario: CAP-01 another workspace and no workspace see nothing
- **GIVEN** held items for workspaces A and B, connected as `mycrm_app`
- **WHEN** acting as A it selects all rows, updates B's item status to `released` and inserts a row with B's id, and then with no workspace set it selects all rows
- **THEN** A sees only its own rows, the update changes 0 rows, the insert fails with SQLSTATE `42501`, and the unset selection returns 0 rows

### Requirement: CAP-02 A captured mail enters the queue held
`insertHeldItem` SHALL store a mail item as `held` with no verdicts and a `received_at`, keyed by workspace and provider message id, and MUST set `workspace_id` from the workspace context, never from caller input.

#### Scenario: CAP-02 an inserted item is held with no verdicts
- **GIVEN** workspace A and a mail item with source id `m1`, sender `sender@x.test`, a subject and a snippet
- **WHEN** `insertHeldItem` runs for workspace A as `mycrm_app`
- **THEN** one row exists with status `held`, `sender_verdict` and `thread_verdict` null, `received_at` set, and `workspace_id` equal to A's id

### Requirement: CAP-03 The two checks are declared as router tasks
The capture capability SHALL declare `check-sender` and `check-thread` through the AI router, each tier `small`, non-essential, autonomy `read`, with output `{ "verdict": "allow" | "hold" }`, and MUST NOT import a model SDK outside `packages/ai`.

#### Scenario: CAP-03 the tasks accept allow and hold and reject any other verdict
- **GIVEN** the capture tasks registered through the router
- **WHEN** their output validators check `{ verdict: "allow" }`, `{ verdict: "hold" }` and `{ verdict: "maybe" }`
- **THEN** the first two pass and the third fails, and the registered names and tiers are `check-sender` and `check-thread` with tier `small`

### Requirement: CAP-04 An item is released only when both checks pass
`processHeldItem` SHALL run `check-sender` and `check-thread` for a held item and set its status to `released` with a `released_at` and both verdicts `allow` only when both checks return `allow`.

#### Scenario: CAP-04 both checks allow releases the item
- **GIVEN** a held item in workspace A and a router whose `check-sender` and `check-thread` both return `allow`
- **WHEN** `processHeldItem` runs for the item
- **THEN** the row has status `released`, `released_at` set, `sender_verdict` and `thread_verdict` both `allow`, and the provider received the sender call then the thread call in order

### Requirement: CAP-05 A check that says hold keeps the item held
When either check returns verdict `hold`, `processHeldItem` SHALL leave the item `held`, record which check held it, and MUST NOT run the remaining check.

#### Scenario: CAP-05 a hold verdict from either check keeps it held
- **GIVEN** two held items; for the first `check-sender` returns `hold`, and for the second `check-sender` returns `allow` and `check-thread` returns `hold`
- **WHEN** `processHeldItem` runs for each
- **THEN** the first stays `held` with `held_reason` `sender` and the provider received no thread call for it; the second stays `held` with `held_reason` `thread`; neither row has a `released_at`

### Requirement: CAP-06 A classifier failure keeps the item held
If either check fails for any reason other than a verdict (including `input_invalid`), `processHeldItem` SHALL leave the item `held` with the reason recorded and MUST NOT release it.

#### Scenario: CAP-06 an outage, invalid output and cap denial all stay held
- **GIVEN** three held items and a router scripted to return `provider_error` for the first, `invalid_output` for the second and `cap_reached` for the third
- **WHEN** `processHeldItem` runs for each
- **THEN** all three stay `held` with `held_reason` equal to the error, none has a `released_at`, and no item reaches status `released`

### Requirement: CAP-07 A held item can be retried later
A held item SHALL stay eligible for `processHeldItem` and MUST be releasable on a later run when both checks then pass, without creating a second queue row.

#### Scenario: CAP-07 an item held by an outage is released when the provider recovers
- **GIVEN** an item held by a `provider_error`, then a router that returns `allow` for both checks
- **WHEN** `processHeldItem` runs again for the item
- **THEN** the item becomes `released` with both verdicts `allow`, and there is still exactly one row for the source id

### Requirement: CAP-08 One queue item per provider message id
The database SHALL allow at most one `capture_items` row per `(workspace_id, source_id)`, so the same mail is never queued twice. `insertHeldItem` for a source already queued MUST NOT throw and MUST leave the existing row unchanged.

#### Scenario: CAP-08 two concurrent inserts for the same source keep one row
- **GIVEN** no item for source id `m1` in workspace A
- **WHEN** two transactions insert `(A, m1)` concurrently
- **THEN** exactly one commits and the other fails on the unique constraint, leaving one row; and after `processHeldItem` releases it, a further `insertHeldItem` for `(A, m1)` returns without error and the row is still `released` with its verdicts unchanged

### Requirement: CAP-09 A mail with no subject or snippet can still be released
`processHeldItem` SHALL pass an empty string to `check-thread` for a null `subject` or `snippet`, and the `check-thread` input validator MUST accept empty strings, so a mail without a subject or snippet is classified rather than held forever.

#### Scenario: CAP-09 a held item with null subject and snippet is released when both checks allow
- **GIVEN** a held item in workspace A with `subject` and `snippet` both null, and a router whose `check-sender` and `check-thread` both return `allow`
- **WHEN** `processHeldItem` runs for the item
- **THEN** the thread call received `{ subject: "", snippet: "" }`, and the row has status `released` with both verdicts `allow` and no `held_reason`
