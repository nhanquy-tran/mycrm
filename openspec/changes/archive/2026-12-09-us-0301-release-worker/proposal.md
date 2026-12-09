Story: US-0301
Feature: F-03
Implements #132
Depends on: #71, #72
Touches: capture, packages/db/migrations, apps/worker/src/main.ts, apps/worker/package.json

# Capture worker releases held mail through the classifier

## Why

US-0301: `processHeldItem` (capture store) runs the sender check, thread check and the personal/internal classifier (#71), but nothing calls it, so synced mail (#72) stays held forever. This change adds the release step to the worker: on every tick, after the sync, each held item is processed through the real AI router (ADR-0007). Business mail is released; personal and internal mail stays held with its kind; any failure leaves the item held (rule 7).

## What changes

- Migration `NNNN_capture_held_workspaces.sql`: `list_held_workspaces()`, owner capture, `security definer`, returning only the ids of workspaces that have a retryable held item, plus a partial index on retryable held items.
- `listHeldWorkspaces` (calls that function) and `listHeldSourceIds` (a workspace's oldest retryable held source ids, limited; items held by the sender or thread verdict or by invalid input are skipped) in the capture store.
- `runReleaseTick` in the capture capability, given the capture store the worker built: for each workspace with held items, process each listed item with `processHeldItem`, isolating each item's and each workspace's failure so the tick never throws.
- `createCaptureRouter`: builds the platform router (`createPlatformRouter` from `packages/ai`, so workspace AI settings, the cost gate and the egress log apply) over the worker's pool and encryption key.
- Worker `main.ts` runs sync (#72) then release in the same tick, with the no-overlap flag #72 adds (main's worker has none yet).

## Out of scope

- Turning released items into records with evidence (F-04 to F-06).
- Changing `processHeldItem`, the checks or the classifier prompt (#69, #71).
- Retrying personal or internal items (terminal, CAP-34), re-checking items held by the sender or thread verdict (for example after exclusion rules change), and a UI for held items.
- A second worker replica or a job queue; one worker process is assumed.

## Impact

- New: `packages/db/migrations/NNNN_capture_held_workspaces.sql`, `apps/api/src/capabilities/capture/release.ts`.
- Changed: `capture/store.ts` (`listHeldSourceIds`), `capture/index.ts` (exports), `apps/worker/src/main.ts`, `apps/worker/package.json` (`@mycrm/ai`).
