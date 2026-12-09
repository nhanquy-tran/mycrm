## Records
- [ ] `records/ai-value.ts`: remove `admitted`, call `admit` before writing, add `NotAdmittedError`; export it from `records/index.ts`

## Entity resolution
- [ ] `entity-resolution/index.ts`: admit `record_create` before creating a contact or company and `internal_write` before a hookless fill
- [ ] `entity-resolution/captured.ts`: drop the marker and its comment

## Capture
- [ ] `capture/store.ts`: add the `isHeld` option; a held error ends the attempt loop, keeps the item `pending` with `resolve_error` `NotAdmittedError` and keeps the claim
- [ ] `apps/worker/src/main.ts`: pass `isHeld: (err) => err instanceof NotAdmittedError`

## Tests
- [ ] Update `apps/api/src/capabilities/records/field-locks.db.test.ts` and `apps/api/src/capabilities/entity-resolution/captured.test.ts` (no marker); add the DEC-26 and CAP-52 cases to `apps/api/src/capabilities/capture/resolve.db.test.ts`; add `apps/api/src/capabilities/records/admission.db.test.ts` and `apps/api/src/capabilities/entity-resolution/admission.db.test.ts`
