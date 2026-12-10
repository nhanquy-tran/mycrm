import { describe, expect, it } from "vitest";
import { checkAuditCoverage } from "../audit";
import { withAppRole, withWorkspace } from "../workspaces";
import { applyPath, batchStatus } from "./apply-kit.test";
import { enabled, sqlState, useImportDb } from "./import-kit.test";

describe.skipIf(!enabled)("import apply migration (database)", () => {
  const kit = useImportDb();

  it("IMP-25 migration adds the columns, the statuses and the narrow update grants", async () => {
    const pool = kit.pool();
    const cols = async (table: string) =>
      (await pool.query<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [table])).rows.map((r) => r.column_name);
    const batchCols = await cols("import_batches");
    const rowCols = await cols("import_rows");
    expect(batchCols).toContain("applied_at");
    for (const c of ["applied_at", "result_record_id", "previous_values", "written_fields", "apply_error"]) expect(rowCols, c).toContain(c);

    const canUpdate = async (table: string, column: string) =>
      Boolean((await pool.query<{ ok: boolean }>("select has_column_privilege('mycrm_app', $1, $2, 'update') as ok", [table, column])).rows[0]?.ok);
    for (const c of ["status", "applied_at", "expires_at"]) expect(await canUpdate("import_batches", c), `batches ${c}`).toBe(true);
    for (const c of ["workspace_id", "created_by", "object", "mapping", "row_count", "create_count", "created_at"]) expect(await canUpdate("import_batches", c), `batches ${c}`).toBe(false);
    for (const c of ["applied_at", "result_record_id", "previous_values", "written_fields", "apply_error"]) expect(await canUpdate("import_rows", c), `rows ${c}`).toBe(true);
    for (const c of ["workspace_id", "batch_id", "row_number", "action", "matched_record_id", "data", "error_code"]) expect(await canUpdate("import_rows", c), `rows ${c}`).toBe(false);

    for (const table of ["import_batches", "import_rows"]) {
      const t = (await pool.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass", [`public.${table}`])).rows[0];
      expect(t, table).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
      const policies = await pool.query<{ cmd: string }>("select cmd from pg_policies where tablename = $1 and 'mycrm_app' = any(roles)", [table]);
      expect(policies.rows.map((p) => p.cmd), table).toContain("UPDATE");
    }
    expect((await checkAuditCoverage(pool)).filter((m) => /import_(batches|rows)/.test(m))).toEqual([]);

    // the status check admits the five statuses and nothing else
    const a = await kit.newWorkspace();
    const insertWith = (status: string) =>
      kit.seed(
        `insert into import_batches (workspace_id, object, status, mapping, row_count, create_count, update_count, error_count, created_by, created_at, expires_at)
         values ($1, 'contacts', $2, '{}', 0, 0, 0, 0, $3, now() - interval '1 hour', now() + interval '1 day')`,
        [a.ws, status, a.member.user],
      );
    for (const status of ["previewed", "applying", "committed", "partial", "undone"]) await expect(insertWith(status), status).resolves.toBeDefined();
    let state: string | undefined;
    try {
      await insertWith("bogus");
    } catch (e) {
      state = sqlState(e);
    }
    expect(state).toBe("23514");

    // apply_error only takes the three codes
    const batch = await kit.batch(a.ws, a.member.user, 60, 1);
    const setError = (code: string) => withWorkspace(pool, a.ws, (c) => c.query("update import_rows set apply_error = $2 where batch_id = $1", [batch, code]), { kind: "person", id: a.member.user });
    for (const code of ["record_missing", "email_taken", "write_failed"]) expect((await setError(code)).rowCount, code).toBe(1);
    let badState: string | undefined;
    try {
      await setError("whatever");
    } catch (e) {
      badState = sqlState(e);
    }
    expect(badState).toBe("23514");
    await kit.seed("update import_rows set apply_error = null where batch_id = $1", [batch]);

    // the apply body cannot choose the expiry or the status
    const res = await kit.request(a.member.cookie, "POST", applyPath(batch), JSON.stringify({ expires_at: "2099-01-01T00:00:00Z", status: "undone" }));
    expect(res.status).toBe(200);
    expect(await batchStatus(kit, batch)).toBe("committed");
    expect(await kit.count("select 1 from import_batches where id = $1 and expires_at < now() + interval '31 days'", [batch])).toBe(1);
  });

  it("IMP-35 another workspace's rows cannot be updated", async () => {
    const pool = kit.pool();
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const batch = await kit.batch(a.ws, a.member.user, 60 * 24 * 29, 3);
    expect((await kit.request(a.member.cookie, "POST", applyPath(batch))).status).toBe(200);
    expect(await batchStatus(kit, batch)).toBe("committed");

    const digestB = await kit.recordDigest(b.ws);
    const rowsSql = "update import_rows set apply_error = 'write_failed' where batch_id = $1";
    const batchSql = "update import_batches set status = 'undone' where id = $1";
    const rowsAsB = await withWorkspace(pool, b.ws, (c) => c.query(rowsSql, [batch]));
    const batchAsB = await withWorkspace(pool, b.ws, (c) => c.query(batchSql, [batch]));
    expect(rowsAsB.rowCount).toBe(0);
    expect(batchAsB.rowCount).toBe(0);

    const rowsUnset = await withAppRole(pool, (c) => c.query(rowsSql, [batch]));
    const batchUnset = await withAppRole(pool, (c) => c.query(batchSql, [batch]));
    expect(rowsUnset.rowCount).toBe(0);
    expect(batchUnset.rowCount).toBe(0);

    expect(await batchStatus(kit, batch)).toBe("committed");
    expect(await kit.count("select 1 from import_rows where batch_id = $1 and apply_error is not null", [batch])).toBe(0);
    expect(await kit.recordDigest(b.ws)).toEqual(digestB);
  });
});
