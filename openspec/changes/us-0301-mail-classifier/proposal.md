Story: US-0301
Feature: F-03
Implements #71
Depends on: #69, #12
Touches: capture, packages/db/migrations

# Personal and internal mail classifier fails closed

## Why

US-0301: personal, internal and excluded mail never reaches the CRM, so a person's private mail stays private. A mail that passes the sender and thread checks (#69) but is personal or internal must never be released into records. This change adds the `classify-mail` router task and the store step that makes `personal` and `internal` the terminal, never-released outcome; exclusion rules are US-0302.

## What changes

- New router task `classify-mail` (tier `small`, non-essential, autonomy `read`, egress `mail_metadata`/`mail_body`) returning `{ kind: "personal" | "internal" | "business" }`.
- `capture_items` gains a nullable `kind` column (`personal`/`internal`/`business`) written only by the store.
- `processHeldItem` runs `classify-mail` after both checks allow: `business` releases; `personal` and `internal` stay `held` with `kind` set and never release; any classifier failure stays `held` (fail closed).
- No HTTP routes and no UI in this change.

## Out of scope

- Exclusion rules by domain, address and label (US-0302): a `business` verdict here can still be excluded there.
- Mail sync and backfill (US-0304, US-0202); records, entity resolution and evidence (F-04, F-05, F-06).

## Impact

- New: `packages/db/migrations/NNNN_capture_item_kind.sql`, `apps/api/src/capabilities/capture/`.
- Changed: the capture store `processHeldItem` and its `tasks.ts`; nothing outside the capture capability.
