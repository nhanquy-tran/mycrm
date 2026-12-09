# Tasks

## 1. Tests first (each test title starts with its requirement ID; fake router, real Postgres)

- [ ] 1.1 Update in place in #69's `apps/api/src/capabilities/capture/capture.db.test.ts` (never weaken them, only add the classifier step): CAP-04 (both checks allow releases the item), CAP-07 (an item held by an outage is released when the provider recovers), CAP-09 (a held item with null subject and snippet is released when both checks allow). CAP-04 lives in this file only.
- [ ] 1.2 `apps/api/src/capabilities/capture/classifier.db.test.ts`: CAP-31 (another workspace cannot see or change kind), CAP-32 (personal and internal mail never releases), CAP-33 (a classifier outage, invalid output and cap denial stay held), CAP-34 (a terminal item is not reclassified). Use a real pool as `mycrm_app` and a router built with the fake provider and the allow-all gate.
- [ ] 1.3 `apps/api/src/capabilities/capture/tasks.test.ts`: CAP-30 (the task accepts the three kinds and rejects others). Also assert the mail text (sender, subject, snippet) reaches the provider only inside the router's `<data>` tags, never in the system prompt: mail text can try to steer the verdict to `business`, accepted because the task is read-only with a fixed output enum.

## 2. Database

- [ ] 2.1 `packages/db/migrations/NNNN_capture_item_kind.sql` (`NNNN` = next free number on main): with `-- owner: capture` on the line before, add the `kind` column with its check, the release check `capture_items_release_needs_business` (`status <> 'released' or kind = 'business'`), the partial index `capture_items_unclassified_held_idx on capture_items (workspace_id, received_at) where status = 'held' and kind is null`, and `grant update (kind) on capture_items to mycrm_app` (design, Data model). RLS stays enabled and forced from #69.

## 3. Capture capability (`apps/api/src/capabilities/capture/`)

- [ ] 3.1 `tasks.ts`: declare `classify-mail` through the router's defineTask (tier `small`, non-essential, autonomy `read`, output `{ kind: "personal" | "internal" | "business" }`, egress `mail_metadata`/`mail_body`).
- [ ] 3.2 `store.ts`: extend `processHeldItem` per design — run `classify-mail` after both checks allow, outside any transaction; release only on `business`, set `kind` and hold forever on `personal`/`internal`, keep `held` with `held_reason` on any error; guard the release and hold writes with `status = 'held' and kind is null`; clear `held_reason` on release; page held items with `where status = 'held' and kind is null order by received_at`; skip items whose `kind` is already set; pass null subject/snippet as `""`.

## 4. Finish

- [ ] 4.1 Run `npm run check` and fix all failures.
