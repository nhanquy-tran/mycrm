Story: US-0401
Feature: F-04
Implements #126
Depends on: #76, #71, #72
Touches: capture, packages/db/migrations, apps/worker/src/main.ts

# Released mail is resolved into records by the capture worker

## Why

US-0401: nothing yet turns captured mail into contacts and companies. #76 adds `resolveReleasedItem` (entity-resolution) but no caller. This change makes the capture worker call it for each item it releases, retry transient errors with backoff, mark permanent failures on the item, and never resolve an item twice (raised on spec PR #117).

## What changes

- Migration `NNNN_capture_item_resolution.sql`: `capture_items` gains `resolve_state` (`pending`, `resolved`, `failed`), `resolve_error` (an error name, never mail text) and `resolve_claimed_at`.
- `pgCaptureStore(pool, ai, { resolver })` takes an injected `ItemResolver` (`(workspaceId, itemId) => Promise<void>`) plus `isPermanent(err)`; capture never imports entity-resolution, so there is no import cycle with #76's `captureReader`. The worker passes `resolveReleasedItem` from entity-resolution's `index.ts`.
- `processHeldItem` calls `resolveItem` right after it releases an item. `resolvePendingItems(workspaceId, limit)` retries items still `pending`.
- `apps/worker/src/main.ts` builds the store with the resolver and runs `resolvePendingItems` on each tick.

## Out of scope

- The resolver itself, evidence and records (#73, #76); sync that fills the queue (#72); merge suggestions (US-0402).
- Resolving recipients or other participants: only the sender, as #76 does.
- Routes and UI. A review screen for `failed` items.
