# Notes

## Summary
- `customisation/fill.ts`: router task `field-fill`, `parseFill` output filter, `pickSamples` (SQL pages of 100 by `(received_at, id)`, person decisions checked through `evidenceTx(...).getWinningValue`, scan cap 500), `previewField`, `backfillField`, and `applyBackfill` (the approval step).
- `describe.ts`: `settingsHandler` dispatches kind `custom_field_backfill` to `applyBackfill`; no second handler registered. The approving admin comes from `app.actor_id`.
- `routes.ts`: `POST /customisation/fields/:id/preview` and `/backfill`, admin only, `cache-control: no-store`.
- `evidence/store.ts`: the transaction `insertValue` accepts `custom.<key>`; the pool form, `recordValue` and `findValue` still reject it.
- Verified: CUS-30, CUS-32, CUS-37 in `fill.test.ts`; CUS-31, 33–36, 38 in `fill.db.test.ts` (run against Postgres); EVD-71 in `field-allowlist.test.ts`. `npm run check` and `npm run build` pass.
- Not run: `bash .factory/core/scripts/pack-gates.sh` (the shell asked for approval).

## Docs to update
- `docs/architecture.md`: the `settings` handler also serves kind `custom_field_backfill`; `field_values` may hold `custom.<key>` evidence.
- A web page for preview and backfill: open a follow-up item under F-10.
