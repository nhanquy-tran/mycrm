## ADDED Requirements

### Requirement: DEC-23 The resolver admits record creation
`pgEntityResolver.resolveParticipant` SHALL call `admit` with class `record_create` and actor `system` on its transaction before it creates a contact or company, and with class `internal_write` before it fills a field of an existing contact without the hook, and MUST reject with `NotAdmittedError` and roll back unless the answer is `run`.

#### Scenario: DEC-23 off or suggest creates no records
- **GIVEN** a workspace with `record_create` set to `off`, then to `suggest`, and an unknown sender
- **WHEN** `resolveParticipant` runs
- **THEN** both reject with `NotAdmittedError` and no contact, company or `entity_identities` row exists
- Test file: `apps/api/src/capabilities/entity-resolution/admission.db.test.ts`

#### Scenario: DEC-23 a hookless fill needs the internal write class
- **GIVEN** an existing contact without a title, `internal_write` set to `off`, and a sender whose signature has a title
- **WHEN** `resolveParticipant` runs without `onWritten`
- **THEN** it rejects with `NotAdmittedError` and the contact is unchanged
- Test file: `apps/api/src/capabilities/entity-resolution/admission.db.test.ts`

### Requirement: DEC-24 A held release stays pending and retries
`resolveReleasedItem` SHALL pass no marker and SHALL reject with `NotAdmittedError` when admission does not answer `run`; that error MUST NOT be a permanent failure (the worker treats it as held, DEC-26), so the item resolves on a later run once the level allows it.

#### Scenario: DEC-24 a refused release resolves after the level is raised
- **GIVEN** a released item with `record_create` set to `off`
- **WHEN** `resolveReleasedItem` runs, the level is set to `do_and_tell`, and it runs again
- **THEN** the first run rejects with `NotAdmittedError` (not an `ItemNotFoundError`, `ItemNotReleasedError` or `InvalidAddressError`) and creates nothing, and the second creates the contact and company with evidence
- Test file: `apps/api/src/capabilities/entity-resolution/captured.test.ts`

### Requirement: DEC-25 Admission is per workspace
Admission in the resolver and in `applyAiValue` MUST use the workspace of the item, so another workspace's level never changes the answer.

#### Scenario: DEC-25 workspace B's level does not affect workspace A
- **GIVEN** `record_create` `off` in workspace B and the default in workspace A, each with a released item
- **WHEN** both items are resolved
- **THEN** A's item creates records and B's rejects with `NotAdmittedError`
- Test file: `apps/api/src/capabilities/entity-resolution/admission.db.test.ts`
