import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { enabled, sqlState, useImportDb } from "./import-kit.test";
import { purgeExpiredBatches } from "./purge";

describe.skipIf(!enabled)("import purge (database)", () => {
  const kit = useImportDb();

  // the purge deletes expired batches of every workspace, so the whole test holds the shared sweep lock
  it("IMP-21 purge removes expired batches in all workspaces and keeps live ones", async () => {
    await kit.withSweepLock(async () => {
      const pool = kit.pool();
      const a = await kit.newWorkspace();
      const b = await kit.newWorkspace();
      const expiredA = await kit.batch(a.ws, a.member.user, -1, 3);
      const expiredB = await kit.batch(b.ws, b.member.user, -30, 2);
      const liveA = await kit.batch(a.ws, a.member.user, 60, 4);

      await purgeExpiredBatches(pool);
      expect(await kit.count("select 1 from import_batches where id = any($1)", [[expiredA, expiredB]])).toBe(0);
      expect(await kit.count("select 1 from import_rows where batch_id = any($1)", [[expiredA, expiredB]])).toBe(0);
      expect(await kit.count("select 1 from import_batches where id = $1", [liveA])).toBe(1);
      expect(await kit.count("select 1 from import_rows where batch_id = $1", [liveA])).toBe(4);

      await purgeExpiredBatches(pool);
      expect(await kit.count("select 1 from import_batches where id = $1", [liveA])).toBe(1);
      expect(await kit.count("select 1 from import_rows where batch_id = $1", [liveA])).toBe(4);

      // a failing delete throws and removes nothing
      const another = await kit.batch(b.ws, b.member.user, -5, 2);
      await expect(purgeExpiredBatches(kit.failingPool(/import_purge_expired|delete\s+from/i))).rejects.toThrow();
      expect(await kit.count("select 1 from import_batches where id = any($1)", [[liveA, another]])).toBe(2);
      expect(await kit.count("select 1 from import_rows where batch_id = $1", [liveA])).toBe(4);
      await purgeExpiredBatches(pool);

      // public cannot execute the function; the app role can
      const grants = await pool.query(
        `select exists (select 1 from aclexplode(coalesce(proacl, acldefault('f', proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub,
                has_function_privilege('mycrm_app', 'public.import_purge_expired()', 'execute') as app,
                prosecdef, proconfig
           from pg_proc where oid = 'public.import_purge_expired()'::regprocedure`,
      );
      expect(grants.rows[0]).toMatchObject({ pub: false, app: true, prosecdef: true });
      expect(String(grants.rows[0].proconfig)).toContain("search_path=");

      // an owner that cannot bypass RLS makes the function raise 42501, and the change is rolled back
      const c = await pool.connect();
      let state: string | undefined;
      try {
        await c.query("begin");
        const role = "nobypass_" + randomUUID().replace(/-/g, "").slice(0, 12);
        await c.query(`create role ${role} nosuperuser nobypassrls`);
        await c.query(`alter function public.import_purge_expired() owner to ${role}`);
        await c.query("set local role mycrm_app");
        try {
          await c.query("select public.import_purge_expired()");
        } catch (err) {
          state = sqlState(err);
        }
      } finally {
        await c.query("rollback");
        c.release();
      }
      expect(state).toBe("42501");
      expect(await kit.count("select 1 from import_batches where id = $1", [liveA])).toBe(1);
    });
  }, 30_000);
});
