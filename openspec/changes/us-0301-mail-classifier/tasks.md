# Tasks

## 1. Tests first (each test title starts with its requirement ID; fake router, real Postgres)

- [ ] 1.1 `apps/api/src/capabilities/capture/classifier.db.test.ts`: CAP-04 (both checks allow releases the item), CAP-11 (another workspace cannot see or change kind), CAP-12 (personal and internal mail never releases), CAP-13 (a classifier outage, invalid output and cap denial stay held), CAP-14 (a terminal item is not reclassified). Use a real pool as `mycrm_app` and a router built with the fake provider and the allow-all gate.
- [ ] 1.2 `apps/api/src/capabilities/capture/tasks.test.ts`: CAP-10 (the task accepts the three kinds and rejects others).

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_capture_item_kind.sql` (`NNNN` = next free number on main): `alter table capture_items add column kind text check (kind in ('personal', 'internal', 'business'))` and `grant update (kind) on capture_items to mycrm_app`, with `-- owner: capture` on the line before (design, Data model).

## 3. Capture capability (`apps/api/src/capabilities/capture/`)

- [ ] 3.1 `tasks.ts`: declare `classify-mail` through the router's defineTask (tier `small`, non-essential, autonomy `read`, output `{ kind: "personal" | "internal" | "business" }`, egress `mail_metadata`/`mail_body`).
- [ ] 3.2 `store.ts`: extend `processHeldItem` per design — run `classify-mail` after both checks allow, outside any transaction; release only on `business`, set `kind` and hold forever on `personal`/`internal`, keep `held` with `held_reason` on any error; guard the release and hold writes with `status = 'held' and kind is null`; skip items whose `kind` is already set; pass null subject/snippet as `""`.

## 4. Finish

- [ ] 4.1 Run `npm run check` and fix all failures.
