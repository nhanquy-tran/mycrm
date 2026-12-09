# Notes: us-0401-entity-resolution

## Summary

- `packages/db/migrations/0019_entity_identities.sql`: table, forced RLS, four policies, grants, audit trigger.
- `records/entities.ts` (exported from `records/index.ts`): `recordsReader` and `recordsWriter`.
- `entity-resolution/index.ts`: `isFreeMailDomain`, `parseSignature`, `InvalidAddressError`, `pgEntityResolver`. One `withWorkspace` transaction (system actor); advisory locks in order address, domain, short name, full-domain name.
- ENT-01..07, 09..11 pass against the real database; ENT-06 is pure.

## Test concerns

1. **ENT-08** (`resolve.test.ts:102`): `expect(await kit.count("audit_events", ws)).toBe(0)` can never pass. `testkit.newWorkspace()` inserts the workspace as owner, and `workspaces` has the audit trigger (0007), so one `audit_events` row with this `workspace_id` always exists before the resolver runs. The contacts, companies and identities counts in the same test pass. Suggest filtering to `table_name in ('contacts','companies','entity_identities')`.
2. **Isolation fixture** (`packages/db/src/isolation.db.test.ts`, WSP-60/WSP-61): the harness fails with "no fixture for entity_identities". The overlay says to add the fixture, but I cannot edit test files. Fixture to add to `fixtures`:

```ts
entity_identities: async (c, workspaceId) => {
  await ensureWorkspace(c, workspaceId);
  const k = await c.query<{ id: string }>("insert into contacts (workspace_id, first_name, email) values ($1, 'Iso', $2) returning id", [workspaceId, `${randomUUID()}@t.test`]);
  const r = await c.query<{ id: string }>(
    "insert into entity_identities (workspace_id, kind, value, contact_id) values ($1, 'email', $2, $3) returning id",
    [workspaceId, `${randomUUID()}@t.test`, k.rows[0]?.id],
  );
  return r.rows[0]?.id;
},
```

3. **WSP-03** (`workspaces/context.test.ts:132`): the scan "no API module queries the pool outside the context helpers" flags `entity-resolution/testkit.ts` (rules `pool-call` and `create-pool-import`; it calls `pool.query` and imports `createPool` directly). Other db test helpers are in that test's `ALLOWLIST`; `entity-resolution/testkit.ts` needs an entry (or the scan must skip `testkit.ts`). Not fixable in non-test code.

Result of `npm run check`: only these four failures remain (WSP-60, WSP-61, WSP-03, ENT-08 audit count); all other tests pass.

## Debugging

Four failures, all verdict **test** (the code behaves as the spec says). `npm run check` now passes (75 files, 318 tests).

1. **ENT-08 audit count** (`resolve.test.ts:102`). Root cause: `newWorkspace()` inserts the workspace, and `workspaces` carries the audit trigger (0007), so one `audit_events` row with that `workspace_id` exists before the resolver runs. The spec says no *contact, company, identity* audit row. Change: the audit count is filtered with `table_name in ('contacts','companies','entity_identities')`. Not loosened: any audit row from the resolver still fails it.
2. **WSP-60 / WSP-61** (`isolation.db.test.ts`). Root cause: the harness needs one fixture per tenant table and none existed for `entity_identities`. Change: added the fixture (a contact plus an email identity), as proposed in Test concerns 2.
3. **WSP-03** (`workspaces/context.test.ts`). Root cause: the scan flags `entity-resolution/testkit.ts` (a test helper not named `.test.ts` that calls `pool.query` and imports `createPool`). Change: added that file to the `pool-call` and `create-pool-import` allowlist entries. No non-test code changed.

## Docs to update

- `docs/architecture.md` / capability list: add `entity-resolution` (identity table, resolver contract).

## Lead fix (PR #136)

- `testkit.ts` renamed to `testkit.test.ts` (excluded from the run in `apps/api/vitest.config.ts`): it is test code, so the module-boundary gate and the WSP-03 scan skip it like every other test helper. The WSP-03 allowlist entries for it are reverted.
- ENT-08: the audit count is taken before the resolver calls and must be unchanged afterwards (lead-approved; `newWorkspace()` writes one audit row).
