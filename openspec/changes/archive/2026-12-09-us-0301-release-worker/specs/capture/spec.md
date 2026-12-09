## ADDED Requirements

### Requirement: CAP-60 Held workspaces are listed by id only
`list_held_workspaces()` SHALL return the id of each workspace that has at least one retryable item (status `held`, `kind` null, and `held_reason` null or any value other than the final verdicts `sender`, `thread` and `input_invalid`), once each, and nothing else. It MUST be executable by `mycrm_app` and not by `public`.

#### Scenario: CAP-60 only workspaces with unclassified held items are returned as ids
- **GIVEN** workspace A with a held unclassified item, B with two, C with only a released item and a held item of kind `personal`, and D with only an item held with `held_reason` `sender`
- **WHEN** `listHeldWorkspaces` runs as `mycrm_app` with no workspace set
- **THEN** it returns exactly the ids of A and B, once each, and a role other than `mycrm_app` has no execute right on the function

### Requirement: CAP-61 A workspace's held items are listed oldest first, within a limit
`listHeldSourceIds` SHALL return, inside the given workspace's context, the source ids of retryable items, oldest `received_at` first, at most the limit. A retryable item has status `held`, `kind` null, and `held_reason` null or an outage reason (`provider_error`, `invalid_output`, `cap_reached` or any other router error). Items held with the final verdicts `sender`, `thread` or `input_invalid` MUST NOT be listed, so they never fill a batch.

#### Scenario: CAP-61 the list is scoped, ordered and limited
- **GIVEN** workspace A with three held unclassified items received at different times, a released item and a `personal` item, and workspace B with a held item
- **WHEN** `listHeldSourceIds` runs for A with limit 2
- **THEN** it returns the two oldest unclassified source ids in order, and none of B's, the released item's or the `personal` item's

#### Scenario: CAP-61 items held by a final verdict are not listed
- **GIVEN** workspace A with, oldest first, an item held with `held_reason` `sender`, one with `thread`, one with `input_invalid`, one with `provider_error`, one with `cap_reached` and one never processed (`held_reason` null)
- **WHEN** `listHeldSourceIds` runs for A with limit 50
- **THEN** it returns exactly the `provider_error`, `cap_reached` and never-processed source ids, in that order

### Requirement: CAP-62 The release tick processes every held item through the classifier
`runReleaseTick` SHALL, for each held workspace, call `processHeldItem` on the capture store it is given for each listed item, and MUST NOT build a store of its own, so business mail is released and personal or internal mail stays held with its kind.

#### Scenario: CAP-62 business is released and personal stays held across workspaces
- **GIVEN** held items: A has a business mail and a personal mail, B has a business mail, and a capture store built over a router whose checks allow and whose `classify-mail` answers by item
- **WHEN** `runReleaseTick` runs
- **THEN** both business items are `released` with `released_at` set, A's personal item is `held` with `kind` `personal` and no `released_at`, and each item was processed in its own workspace

### Requirement: CAP-63 One failure does not stop the tick
`runReleaseTick` SHALL isolate each item and each workspace: a throw from `processHeldItem` or `listHeldSourceIds` MUST NOT prevent other items and workspaces from being processed, and the tick MUST NOT throw.

#### Scenario: CAP-63 a throwing item and a failing workspace do not stop the rest
- **GIVEN** workspaces A (items a1 then a2), B (item b1) and C (item c1), where `processHeldItem` throws for a1 and `listHeldSourceIds` throws for B
- **WHEN** `runReleaseTick` runs
- **THEN** it resolves, `processHeldItem` was called for a1, a2 and c1, and the two errors were reported once each

### Requirement: CAP-64 A router outage keeps mail held and a later tick releases it
When the router fails (`provider_error`, `invalid_output`, `cap_reached`), `runReleaseTick` SHALL leave the items `held` and MUST NOT throw; a later tick with a working router SHALL release them.

#### Scenario: CAP-64 an outage leaves items held and recovery releases them
- **GIVEN** two held items and a capture store over a router that answers `provider_error`
- **WHEN** `runReleaseTick` runs, then runs again with a store over a router that allows both checks and classifies `business`
- **THEN** after the first run both are `held` with `held_reason` `provider_error` and no `released_at`, and after the second both are `released` with no `held_reason`

### Requirement: CAP-65 A failing workspace list does nothing
If `list_held_workspaces()` fails, `runReleaseTick` SHALL resolve without calling `processHeldItem` and report the error.

#### Scenario: CAP-65 a database failure on the list changes nothing
- **GIVEN** a pool whose `list_held_workspaces()` call rejects
- **WHEN** `runReleaseTick` runs
- **THEN** it resolves, `processHeldItem` was never called, and one error was reported

### Requirement: CAP-66 A tick processes a bounded batch per workspace
`runReleaseTick` SHALL process at most 50 retryable items per workspace per run, oldest first; the rest MUST stay held and unclassified for the next run, and items held by a final verdict MUST NOT take a place in the batch.

#### Scenario: CAP-66 sixty held items take two ticks
- **GIVEN** 60 held unclassified items in workspace A, 50 older items held with `held_reason` `sender`, and a capture store over a router that allows both checks and classifies `business`
- **WHEN** `runReleaseTick` runs twice
- **THEN** after the first run the 50 oldest are `released` and 10 are `held`, and after the second all 60 are `released`, and no model call was made for a `sender`-held item

### Requirement: CAP-67 The worker releases after each sync and never overlaps
The worker tick SHALL run the sync, then the release step, in that order; a failing sync MUST NOT skip the release; a tick that starts while the previous one is still running MUST be skipped.

#### Scenario: CAP-67 release follows a failing sync and an overlapping tick is skipped
- **GIVEN** a sync job that rejects and a release job, run through the worker tick, and a first tick that has not finished
- **WHEN** the tick runs, and the interval fires again before it ends
- **THEN** the release job ran once after the sync job rejected, and the second tick started neither job

### Requirement: CAP-68 With no provider configured the release fails closed
`createCaptureRouter` SHALL build the platform router; with no `ANTHROPIC_API_KEY` and no workspace AI setting, items MUST stay held with the reason recorded, and no request leaves the process.

#### Scenario: CAP-68 no key and no setting leaves items held and makes no request
- **GIVEN** a held item, an environment without `ANTHROPIC_API_KEY`, no workspace setting and a recording `fetch`
- **WHEN** `runReleaseTick` runs with a capture store built over `createCaptureRouter`
- **THEN** the item is `held` with `held_reason` set and no `released_at`, and `fetch` was never called

### Requirement: CAP-69 Reported errors carry no mail text
Errors the release step reports SHALL name the item's workspace id and source id and the error code, and MUST NOT contain the item's sender, subject or snippet.

#### Scenario: CAP-69 a reported error has no mail text
- **GIVEN** a held item with sender `secret@x.test`, subject `Secret subject`, snippet `Secret snippet`, and `processHeldItem` throwing an error whose message includes the subject
- **WHEN** `runReleaseTick` reports the error
- **THEN** the reported text contains the workspace id and source id and contains none of the sender, subject or snippet
