import { describe, expect, it } from "vitest";
import { checkAuditCoverage } from "../audit";
import { withAppRole, withWorkspace } from "../workspaces";
import { batchStatus } from "./apply.kit.test";
import { enabled, sqlState, useImportDb } from "./import.kit.test";
import { appliedBatch, undoPath } from "./undo.kit.test";

describe.skipIf(!enabled)("import undo migration (database)", () => {
  const kit = useImportDb();

  it("IMP-37 migration adds the undo columns with narrow grants", async () => {
    const pool = kit.pool();
    const cols = async (table: string) =>
      (await pool.query<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [table])).rows.map((r) => r.column_name);
    expect(await cols("import_batches")).toContain("undone_at");
    expect(await cols("import_rows")).toContain("undo_outcome");

    const canUpdate = async (table: string, column: string) =>
      Boolean((await pool.query<{ ok: boolean }>("select has_column_privilege('mycrm_app', $1, $2, 'update') as ok", [table, column])).rows[0]?.ok);
    for (const c of ["status", "applied_at", "expires_at", "undone_at"]) expect(await canUpdate("import_batches", c), `batches ${c}`).toBe(true);
    for (const c of ["workspace_id", "created_by", "object", "mapping", "row_count"]) expect(await canUpdate("import_batches", c), `batches ${c}`).toBe(false);
    for (const c of ["applied_at", "result_record_id", "previous_values", "written_fields", "apply_error", "undo_outcome"]) expect(await canUpdate("import_rows", c), `rows ${c}`).toBe(true);
    for (const c of ["workspace_id", "batch_id", "row_number", "action", "data"]) expect(await canUpdate("import_rows", c), `rows ${c}`).toBe(false);

    for (const table of ["import_batches", "import_rows"]) {
      const t = (await pool.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass", [`public.${table}`])).rows[0];
      expect(t, table).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
    }
    expect((await checkAuditCoverage(pool)).filter((m) => /import_(batches|rows)/.test(m))).toEqual([]);

    // the check admits the four outcomes and nothing else
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const batch = await appliedBatch(kit, a.ws, a.member.user, a.member, "contacts", [{ action: "create", data: { first_name: "Mig", email: "mig@x.test" } }]);
    const setOutcome = (value: string) =>
      withWorkspace(pool, a.ws, (c) => c.query("update import_rows set undo_outcome = $2 where batch_id = $1", [batch, value]), { kind: "person", id: a.admin.user });
    for (const value of ["deleted", "restored", "kept", "record_missing"]) expect((await setOutcome(value)).rowCount, value).toBe(1);
    let state: string | undefined;
    try {
      await setOutcome("whatever");
    } catch (e) {
      state = sqlState(e);
    }
    expect(state).toBe("23514");
    await kit.seed("update import_rows set undo_outcome = null where batch_id = $1", [batch]);

    // an undone batch of workspace A cannot be updated as B or with no workspace
    await kit.seed("update import_batches set status = 'undone', undone_at = now() where id = $1", [batch]);
    const sql = "update import_batches set undone_at = now() where id = $1";
    const asB = await withWorkspace(pool, b.ws, (c) => c.query(sql, [batch]));
    const unset = await withAppRole(pool, (c) => c.query(sql, [batch]));
    expect(asB.rowCount).toBe(0);
    expect(unset.rowCount).toBe(0);

    // the undo body cannot choose the status
    const other = await appliedBatch(kit, a.ws, a.member.user, a.member, "contacts", [{ action: "create", data: { first_name: "Body", email: "body@x.test" } }]);
    const res = await kit.request(a.admin.cookie, "POST", undoPath(other), JSON.stringify({ status: "committed", undone_at: null }));
    expect(res.status).toBe(200);
    expect(await batchStatus(kit, other)).toBe("undone");
    expect(await kit.count("select 1 from import_batches where id = $1 and undone_at is not null", [other])).toBe(1);
  });
});
