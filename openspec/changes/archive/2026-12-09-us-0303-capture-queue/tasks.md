# Tasks

## 1. Tests first (each test title starts with its requirement ID; fake router, real Postgres)

- [x] 1.1 `apps/api/src/capabilities/capture/capture.db.test.ts`: CAP-01 (isolation as `mycrm_app`: another workspace sees nothing, an update changes 0 rows, an insert with another workspace id fails `42501`, no workspace set sees nothing), CAP-02 (an inserted item is held with no verdicts), CAP-04 (both checks allow release), CAP-05 (sender hold and thread hold keep the item held; the second check is not called), CAP-06 (`provider_error`, `invalid_output` and `cap_reached` all stay held), CAP-07 (an item held by an outage is released when the provider recovers), CAP-08 (two concurrent inserts for the same source keep one row; a repeat `insertHeldItem` after release does not throw and leaves the row unchanged), CAP-09 (null subject and snippet are sent as empty strings and the item is released). Use a real pool as `mycrm_app` and a router built with the fake provider and the allow-all gate.
- [x] 1.2 `apps/api/src/capabilities/capture/tasks.test.ts`: CAP-03 (the tasks accept allow and hold and reject any other verdict; names and tiers are `check-sender`/`check-thread` and `small`).

## 2. Database

- [x] 2.1 `packages/db/migrations/NNNN_capture_items.sql` (`NNNN` = next free number on main): table with `-- owner: capture` on the line before `create table`, checks, unique constraint, enable and force RLS, select/insert/update policies on `app.workspace_id`, column-limited update grant to `mycrm_app`, and the ADR-0010 audit trigger (design, Data model).

## 3. Capture capability (`apps/api/src/capabilities/capture/`)

- [x] 3.1 `tasks.ts`: declare `check-sender` and `check-thread` through the router's defineTask (tier `small`, non-essential, autonomy `read`, output `{ verdict: "allow" | "hold" }`, egress `mail_metadata`/`mail_body`).
- [x] 3.2 `store.ts`: `pgCaptureStore(pool, ai)` with `insertHeldItem` and `processHeldItem` per design (classify outside the transaction, `on conflict do nothing` on insert, null subject/snippet passed as `""`, release and hold writes both guarded by `status = 'held'`, actor `system`); export through `index.ts`.

## 4. Finish

- [x] 4.1 Run `npm run check` and fix all failures.
