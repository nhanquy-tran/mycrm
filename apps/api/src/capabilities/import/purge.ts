import type pg from "pg";
import { withAppRole } from "../workspaces";

export async function purgeExpiredBatches(pool: pg.Pool): Promise<number> {
  const r = await withAppRole(pool, (c) => c.query<{ removed: number }>("select public.import_purge_expired() as removed"), { kind: "system", id: null });
  return Number(r.rows[0]?.removed ?? 0);
}
