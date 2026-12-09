Story: US-0401
Feature: F-04
Implements #126
Depends on: #76, #71, #72
Touches: capture, packages/db/migrations, apps/worker/src/main.ts, apps/api/package.json

# Released mail is resolved into records by the capture worker

## Why

US-0401: nothing yet turns captured mail into contacts and companies. #76 adds the entity-resolution resolver (resolveReleasedItem) but no caller. This change resolves every released item: inline right after the capture store releases it, and by a worker sweep that retries transient errors with backoff, marks permanent failures on the item, and never resolves an item twice (raised on spec PR #117).

## What changes

- Migration `NNNN_capture_item_resolution.sql`: `capture_items` gains `resolve_state` (`pending`, `resolved`, `failed`), `resolve_error` (an error name, never mail text) and `resolve_claimed_at`.
- `pgCaptureStore(pool, ai, { resolver })` takes an injected `ItemResolver` (`(workspaceId, itemId) => Promise<void>`) plus `isPermanent(err)`; capture never imports entity-resolution, so there is no import cycle with #76's capture reader. The store never receives a resolver that needs the pool: the worker adapts #76's resolver, which takes `(pool, { workspaceId, itemId })`, into an `ItemResolver` closure.
- The store's release step (processHeldItem, from #69 and #71) calls `resolveItem` right after it releases an item. `resolvePendingItems(workspaceId, limit)` resolves items still `pending`, whoever released them.
- `apps/api/package.json` gains an `./entity-resolution` export beside #72's `./capture`, so the worker can import the resolver and its error classes.
- `apps/worker/src/main.ts` builds the store with the adapted resolver and runs `resolvePendingItems` for each workspace on each tick.

## Known gap (lead decision)

No open change runs the release step in the worker: #72 explicitly leaves processing held items out (its store gets a router stand-in that always rejects), and #71 changes only the store. Until a change runs it with a real router (ADR-0007), production mail stays held and this change's sweep finds nothing to resolve. That job needs its own issue; when it exists, it goes on the `Depends on` line. This change does not depend on it to build or test: the sweep and the inline call are tested directly.

## Out of scope

- Running the release step in the worker and building a router there (see Known gap).
- The resolver itself, evidence and records (#73, #76); sync that fills the queue (#72); merge suggestions (US-0402).
- Resolving recipients or other participants: only the sender, as #76 does.
- Routes and UI. A review screen for `failed` items.
