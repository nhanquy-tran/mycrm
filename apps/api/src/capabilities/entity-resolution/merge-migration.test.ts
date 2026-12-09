import { describe, expect, it } from "vitest";
import { checkAuditCoverage } from "../audit";
import { CONTACT_LINKS } from "../records";
import { enabled, sqlState, useMergeDb } from "./merge-kit.test";

describe.skipIf(!enabled)("merge suggestions migration", () => {
  const kit = useMergeDb();

  it("ENT-30 migration creates the suggestion table with forced RLS, grants, audit trigger and pair key", async () => {
    const pool = kit.pool();
    const t = (await pool.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.merge_suggestions'::regclass")).rows[0];
    expect(t?.relrowsecurity).toBe(true);
    expect(t?.relforcerowsecurity).toBe(true);
    for (const privilege of ["select", "insert", "update", "delete"]) {
      const r = await pool.query("select has_table_privilege('mycrm_app', 'merge_suggestions', $1) as ok", [privilege]);
      expect(r.rows[0].ok, privilege).toBe(true);
    }
    expect((await checkAuditCoverage(pool)).filter((m) => /merge_suggestions/.test(m))).toEqual([]);
    const unique = await pool.query(
      `select pg_get_indexdef(i.indexrelid) as def from pg_index i
       where i.indrelid = 'public.merge_suggestions'::regclass and i.indisunique and not i.indisprimary`,
    );
    expect(unique.rows.some((r: { def: string }) => /workspace_id, contact_a, contact_b/.test(r.def))).toBe(true);

    const { ws } = await kit.newWorkspace();
    const x = await kit.contact(ws, { first: "Pair" });
    const y = await kit.contact(ws, { first: "Pair" });
    const [lo, hi] = x < y ? [x, y] : [y, x];
    const insert = (a: string, b: string) =>
      pool.query("insert into merge_suggestions (workspace_id, contact_a, contact_b, score, reason) values ($1, $2, $3, 95, 'same_email')", [ws, a, b]);
    const reversed = await insert(hi, lo).catch((e: unknown) => sqlState(e));
    expect(reversed).toBe("23514");
    const same = await insert(lo, lo).catch((e: unknown) => sqlState(e));
    expect(same).toBe("23514");
    await insert(lo, hi);
    const twice = await insert(lo, hi).catch((e: unknown) => sqlState(e));
    expect(twice).toBe("23505");
  });

  it("ENT-35 every contact foreign key is handled by the merge", async () => {
    const found = await kit.pool().query(
      `select c.conrelid::regclass::text as tbl, a.attname as col
       from pg_constraint c
       cross join lateral unnest(c.conkey, c.confkey) as k(src, dst)
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.src
       join pg_attribute t on t.attrelid = c.confrelid and t.attnum = k.dst and t.attname = 'id'
       where c.contype = 'f' and c.confrelid = 'public.contacts'::regclass`,
    );
    const handled = new Set<string>([
      ...CONTACT_LINKS.map((l) => `${l.table}.${l.column}`),
      "entity_identities.contact_id",
      "merge_suggestions.contact_a",
      "merge_suggestions.contact_b",
    ]);
    const unhandled = (found.rows as { tbl: string; col: string }[]).map((r) => `${r.tbl}.${r.col}`).filter((k) => !handled.has(k));
    expect(unhandled).toEqual([]);
    expect(CONTACT_LINKS.map((l) => `${l.table}.${l.column}`)).toEqual(expect.arrayContaining(["deals.contact_id", "tasks.contact_id", "notes.contact_id"]));
  });
});
