## Docs to update

- `docs/architecture.md`: add one line under capabilities: "customisation: no-code custom field definitions and values on contacts, companies and deals".
- The feature map row for US-1003 moves to `done` at the completion review.
- `docs/architecture.md`, under the records/entity-resolution merge note if any: "an accepted contact merge moves the dropped contact's custom values through customisation's `moveCustomValues`; the kept contact's value wins".

## Summary (developer)

Migration `0032_custom_fields.sql` (tables, RLS, grants, audit, cap trigger `CF001`, record-delete trigger); `customisation` capability (`routes.ts`, `validate.ts`, `merge.ts`, `index.ts`) mounted in `app.ts`; evidence accepts `custom.<key>` for `recordPersonEdit` and `getWinningValue` only (`evidenceTx` now takes a query-only client so `mergeContacts` can pass its client); `mergeContacts` calls `moveCustomValues`; shared types `FieldDefinition`, `CustomValue`. Migration 0032 applied locally. Passing: CUS-01 to CUS-07, CUS-09, EVD-71, isolation harness, and all earlier tests. Failing because of the tests below: both CUS-08 scenarios.

## Test concerns

- `customisation.db.test.ts` "CUS-08 deleting a contact, a company or a deal removes only its values": its setup inserts two companies with the same name `Acme` for one workspace, which violates `companies_workspace_name_key`. It fails at line 110 before any custom-field code runs. The fixture needs a distinct name per company.
- `merge.db.test.ts` "CUS-08 a contact merge ...": it calls `withWorkspace(pool, ws, (c) => recordsWriter(c).mergeContacts(keep, drop))` with no actor. The `audit_row_change` trigger raises `audit actor not set` for `mycrm_app` without `app.actor_kind`, and `contacts` has that trigger, so the existing `delete from contacts` inside `mergeContacts` fails the same way whatever `moveCustomValues` does. The test needs an actor (`{ kind: "person", id: member }`) as the real merge route has. I did not set an actor in the code to get around it.

## Lead fixes after architect review (PR #197)

- Contact merge now moves custom values (CUS-08) instead of losing them to the record-delete trigger.
- Custom values go through the #118 allow-list and person-edit lock (CUS-05, CUS-06, EVD-71 modified).
- Web surface is #185; design has a Wiring section saying so.

## Debugging

Two CUS-08 failures. Both verdict **test**; the code is correct. This confirms the developer's `## Test concerns`.

1. `customisation.db.test.ts` "deleting a contact, a company or a deal removes only its values"
   - Root cause: two companies named `'Acme'` in one workspace break `companies_workspace_name_key` (`(workspace_id, lower(name))`). Evidence: `duplicate key ... (..., acme) already exists`.
   - After that fix, the delete ran in `withWorkspace` with no actor, so the audit trigger raised `audit actor not set` (ADR 0010).
   - Change: company name is `'Acme ' || gen_random_uuid()::text`; the delete passes `{ kind: "person", id: user }`. Assertions unchanged.
2. `merge.db.test.ts` "a contact merge keeps the kept value and moves the others with their lock"
   - Root cause: both `withWorkspace` calls around `mergeContacts` passed no actor, so the audited update on `custom_field_values` raised `audit actor not set`. Evidence: `withWorkspace` takes the actor as its 4th argument (`workspaces/context.ts`).
   - Change: both calls pass `{ kind: "person", id: member }`. Assertions unchanged.

`npm run check` passes (134 files, 588 tests). I did not run `pack-gates.sh` (the shell denied it).
