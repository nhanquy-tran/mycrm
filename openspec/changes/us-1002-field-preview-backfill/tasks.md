## Customisation
- [ ] `apps/api/src/capabilities/customisation/fill.ts`: task `field-fill`, `parseFill`, `pickSamples`, `previewField` and `backfillField`. Tests: `fill.test.ts` (CUS-30, CUS-32, CUS-37), `fill.db.test.ts` (CUS-31, CUS-33, CUS-34, CUS-35, CUS-36, CUS-38).
- [ ] `apps/api/src/capabilities/customisation/describe.ts`: the `settings` handler from #186 (`settingsHandler`) gains kind `custom_field_backfill`; the skip rule counts only person winners newer than the definition.
- [ ] `routes.ts`: mount the two admin routes; `index.ts` exports the task.

## Evidence
- [ ] `apps/api/src/capabilities/evidence/store.ts`: the transaction form of `insertValue` accepts `custom.<key>`. Test: `field-allowlist.test.ts`.
