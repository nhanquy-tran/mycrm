## Customisation
- [x] `apps/api/src/capabilities/customisation/fill.ts`: task `field-fill`, `parseFill`, `pickSamples`, `previewField` and `backfillField`. Tests: `fill.test.ts` (CUS-30, CUS-32, CUS-37), `fill.db.test.ts` (CUS-31, CUS-33, CUS-34, CUS-35, CUS-36, CUS-38).
- [x] Before starting: #186 and #174 are built (`describe.ts` with `settingsHandler`, and #174's EVD-71 change in `store.ts`). If `settingsHandler` is missing, stop and report; never register a second `settings` handler.
- [x] `apps/api/src/capabilities/customisation/describe.ts` (added by the #186 build): the `settings` handler (`settingsHandler`) gains kind `custom_field_backfill`; the skip rule counts only person winners newer than the definition.
- [x] `routes.ts`: mount the two admin routes; `index.ts` exports the task.

## Evidence
- [x] `apps/api/src/capabilities/evidence/store.ts`: the transaction form of `insertValue` accepts `custom.<key>`. Test: `field-allowlist.test.ts`.
