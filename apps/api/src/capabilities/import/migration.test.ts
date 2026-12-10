import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkAuditCoverage } from "../audit";
import { enabled, useImportDb } from "./import-kit.test";

const MIGRATIONS = join(__dirname, "../../../../../packages/db/migrations");

describe.skipIf(!enabled)("import tables migration", () => {
  const kit = useImportDb();

  it("IMP-13 migration creates both tables with forced RLS, grants, audit trigger and keys", async () => {
    const pool = kit.pool();
    for (const table of ["import_batches", "import_rows"]) {
      const t = (await pool.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass", [`public.${table}`])).rows[0];
      expect(t?.relrowsecurity, table).toBe(true);
      expect(t?.relforcerowsecurity, table).toBe(true);
      for (const [privilege, expected] of [["select", true], ["insert", true], ["delete", true], ["update", false]] as const) {
        const r = await pool.query("select has_table_privilege('mycrm_app', $1, $2) as ok", [table, privilege]);
        expect(r.rows[0].ok, `${table} ${privilege}`).toBe(expected);
      }
      const policies = await pool.query("select cmd from pg_policies where tablename = $1 and 'mycrm_app' = any(roles)", [table]);
      expect((policies.rows as { cmd: string }[]).map((p) => p.cmd).sort(), table).toEqual(["DELETE", "INSERT", "SELECT", "UPDATE"]);
    }
    expect((await checkAuditCoverage(pool)).filter((m) => /import_(batches|rows)/.test(m))).toEqual([]);

    const sql = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => readFileSync(join(MIGRATIONS, f), "utf8"))
      .join("\n");
    expect(sql).toMatch(/-- owner: import\s*\n\s*create table import_batches/);
    expect(sql).toMatch(/-- owner: import\s*\n\s*create table import_rows/);

    const unique = await pool.query(
      `select pg_get_indexdef(i.indexrelid) as def from pg_index i
       where i.indrelid = 'public.import_rows'::regclass and i.indisunique and not i.indisprimary`,
    );
    expect(unique.rows.some((r: { def: string }) => /batch_id, row_number/.test(r.def))).toBe(true);
    const fk = await pool.query(
      `select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.import_rows'::regclass and contype = 'f'`,
    );
    expect(fk.rows.some((r: { def: string }) => /\(batch_id, workspace_id\) REFERENCES import_batches\(id, workspace_id\) ON DELETE CASCADE/.test(r.def))).toBe(true);

    // cascades: a batch deletes its rows, a user deletes their batches, a workspace deletes everything
    const a = await kit.newWorkspace();
    const b = await kit.newWorkspace();
    const first = await kit.batch(a.ws, a.member.user, 60, 3);
    await kit.seed("delete from import_batches where id = $1", [first]);
    expect(await kit.count("select 1 from import_rows where batch_id = $1", [first])).toBe(0);

    await kit.batch(a.ws, a.member.user, 60, 3);
    await kit.batch(a.ws, a.admin.user, 60, 2);
    await kit.seed("delete from users where id = $1", [a.member.user]);
    expect(await kit.batchCount(a.ws)).toBe(1);
    expect(await kit.rowCount(a.ws)).toBe(2);

    await kit.batch(b.ws, b.member.user, 60, 2);
    await kit.seed("delete from workspaces where id = $1", [b.ws]);
    expect(await kit.batchCount(b.ws)).toBe(0);
    expect(await kit.rowCount(b.ws)).toBe(0);
    expect(await kit.batchCount(a.ws)).toBe(1);
  });
});
