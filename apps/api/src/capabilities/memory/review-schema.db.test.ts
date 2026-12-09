import { describe, expect, it } from "vitest";
import { enabled, useMemoryDb } from "./extract-kit.test";
import { makeReviewKit } from "./review-kit.test";

describe.skipIf(!enabled)("memory_reviews schema (database)", () => {
  const mem = useMemoryDb();
  const kit = makeReviewKit(() => mem.pool(), []);

  it("MEM-50 migration creates the table with forced RLS, column grants and the audit trigger", async () => {
    const cls = (await mem.rows("select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.memory_reviews'::regclass"))[0];
    expect(cls).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const trigger = await mem.rows("select tgname from pg_trigger where tgrelid = 'public.memory_reviews'::regclass and tgname = 'audit_row_change'");
    expect(trigger).toHaveLength(1);
    const keys = await mem.rows(
      `select c.contype, array_agg(a.attname::text order by a.attname) as cols
         from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
        where c.conrelid = 'public.memory_reviews'::regclass and c.contype in ('p', 'u') group by c.oid, c.contype`,
    );
    expect(keys).toEqual(
      expect.arrayContaining([
        { contype: "p", cols: ["id"] },
        { contype: "u", cols: ["week_start", "workspace_id"] },
      ]),
    );

    const ws = await mem.newWorkspace();
    await expect(kit.insertReview(ws, { status: "bogus" })).rejects.toMatchObject({ code: "23514" });
    await kit.insertReview(ws, { status: "running", attempts: 1 });
    await expect(kit.insertReview(ws, { status: "running", attempts: 1 })).rejects.toMatchObject({ code: "23505" });

    const asApp = async (sql: string) => {
      const c = await mem.pool().connect();
      try {
        await c.query("begin");
        await c.query("set local role mycrm_app");
        await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
        await c.query("select set_config('app.actor_kind', 'system', true)");
        return await c.query(sql, [ws]);
      } finally {
        await c.query("rollback");
        c.release();
      }
    };
    await expect(asApp("update memory_reviews set week_start = '2020-01-06' where workspace_id = $1")).rejects.toMatchObject({ code: "42501" });
    await expect(asApp("delete from memory_reviews where workspace_id = $1")).rejects.toMatchObject({ code: "42501" });
    expect((await asApp("update memory_reviews set attempts = 2 where workspace_id = $1")).rowCount).toBe(1);
    expect(await kit.reviews(ws)).toHaveLength(1);
  });
});
