# Notes: us-0303-capture-queue

## Test concerns

`packages/db/src/isolation.db.test.ts` (WSP-60 and WSP-61) fails with `capture_items [fixture] no fixture for capture_items`. The overlay rule "New tenant table: add its fixture to `packages/db/src/isolation.db.test.ts`" requires a fixture, but the tools refuse edits to that file for the developer, and the test writer did not add one. Nothing in the code can fix this. Fixture to add inside the `fixtures` map, next to `companies`:

```ts
capture_items: async (c, workspaceId) => {
  await ensureWorkspace(c, workspaceId);
  await c.query("select set_config('app.actor_kind', 'system', true)");
  const r = await c.query<{ id: string }>(
    "insert into capture_items (workspace_id, source_id, sender) values ($1, $2, 'iso@t.test') returning id",
    [workspaceId, randomUUID()],
  );
  return r.rows[0]?.id;
},
```

Everything else in `npm run check` passes (246 tests); task 4.1 is left unticked until this fixture lands.

## Summary

- `packages/db/migrations/0014_capture_items.sql`: `capture_items` (owner: capture), forced RLS, select/insert/update policies, column-limited update grant, audit trigger.
- `apps/api/src/capabilities/capture/tasks.ts`: `check-sender` and `check-thread` router tasks (small, non-essential, read).
- `apps/api/src/capabilities/capture/store.ts`: `pgCaptureStore`. `insertHeldItem` uses `on conflict do nothing`. `processHeldItem` reads in one transaction, classifies with none open, then writes in a second as actor `system`. Release and hold writes are guarded by `status = 'held'`. Any error or `hold` keeps the item held with `held_reason`.
- Verification: CAP-01..CAP-09 in `capture.db.test.ts` (real Postgres) and CAP-03 in `tasks.test.ts` all pass.

## Debugging

- **WSP-60 / WSP-61** (`packages/db/src/isolation.db.test.ts`): `capture_items [fixture] no fixture for capture_items`.
  - Root cause: the new tenant table `capture_items` (migration 0014) had no entry in the `fixtures` map; the harness fails one per table. Code was correct.
  - Evidence: `.factory/tmp/green.log` shows only these two failures; the developer's `## Test concerns` named the same gap.
  - Verdict: test (missing fixture, required by the overlay rule).
  - Change: added a `capture_items` fixture, next to `companies`, inserting one row as actor `system`. No assertion changed.
- Task 4.1 ticked. `npm run check` passes (60 files, 248 tests).

## Docs to update

None.
