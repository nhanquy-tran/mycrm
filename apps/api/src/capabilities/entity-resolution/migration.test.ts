import { describe, expect, it } from "vitest";
import { checkAuditCoverage } from "../audit";
import { enabled, useDatabase } from "./entity.kit.test";

describe.skipIf(!enabled)("entity-resolution migration", () => {
  const kit = useDatabase();

  it("ENT-01 migration creates the identity table with forced RLS, grants, audit trigger and unique key", async () => {
    const pool = kit.pool();
    const t = (
      await pool.query(
        `select relrowsecurity, relforcerowsecurity from pg_class
         where relnamespace = 'public'::regnamespace and relname = 'entity_identities'`,
      )
    ).rows[0];
    expect(t?.relrowsecurity).toBe(true);
    expect(t?.relforcerowsecurity).toBe(true);
    for (const privilege of ["select", "insert", "update", "delete"]) {
      const r = await pool.query("select has_table_privilege('mycrm_app', 'entity_identities', $1) as ok", [privilege]);
      expect(r.rows[0].ok, privilege).toBe(true);
    }
    expect((await checkAuditCoverage(pool)).filter((m) => /entity_identities/.test(m))).toEqual([]);
    const unique = await pool.query(
      `select pg_get_indexdef(i.indexrelid) as def from pg_index i
       where i.indrelid = 'public.entity_identities'::regclass and i.indisunique and not i.indisprimary`,
    );
    expect(unique.rows.some((r: { def: string }) => /workspace_id, kind, value/.test(r.def))).toBe(true);
  });
});
