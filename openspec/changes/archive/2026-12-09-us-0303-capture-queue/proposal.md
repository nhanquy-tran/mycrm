Story: US-0303
Feature: F-03
Implements #69
Depends on: none
Touches: capture, packages/db/migrations

# Capture queue holds mail until both checks pass

## Why

US-0303: captured mail sits in a queue until its sender check and thread check both pass, and stays held if a check fails, so a classifier outage never leaks mail into records. This change delivers the queue and the fail-closed check runner; the sync that fills the queue is US-0304.

## What changes

- New capability `capture` with migration `packages/db/migrations/NNNN_capture_items.sql`: table `capture_items` (owner: capture), one row per workspace per provider message id, `status` `held` or `released`, forced RLS and the ADR-0010 audit trigger.
- Two router tasks `check-sender` and `check-thread` (tier `small`, non-essential, autonomy `read`), each returning `{ verdict: "allow" | "hold" }`.
- `pgCaptureStore(pool, ai)` exposing `insertHeldItem` (queue a mail as `held`) and `processHeldItem` (run both checks; release only when both are `allow`, otherwise keep `held` with a `held_reason`).
- Depends on none: the queue needs only the AI router and cost gate (US-1303, merged); it does not read Google connections (US-0201, #17), and the sync that fills the queue from a connected mailbox is US-0304.
- No HTTP routes and no UI in this change; the worker drives the queue in US-0304.

## Out of scope

- Mail sync, backfill and the progress view (US-0304, US-0202).
- Exclusion rules and the personal/internal/excluded outcomes (US-0301, US-0302): a `hold` verdict is recorded, but a permanently held item's terminal state is decided there.
- Records, entity resolution and evidence (F-04, F-05, F-06).

## Impact

- New: `packages/db/migrations/NNNN_capture_items.sql`, `apps/api/src/capabilities/capture/`.
- Changed: nothing outside the new capability; no `app.ts` or `main.ts` wiring and no shared index edit in this change.
