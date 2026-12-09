import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll } from "vitest";

export const url = process.env.DATABASE_URL;
export const enabled = Boolean(url) || Boolean(process.env.CI);

export type Kit = {
  pool: () => pg.Pool;
  newWorkspace: () => Promise<string>;
  count: (table: string, ws: string, where?: string) => Promise<number>;
};

export function useDatabase(): Kit {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });
  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.end();
  });
  return {
    pool: () => pool,
    newWorkspace: async () => {
      const ws = randomUUID();
      workspaces.push(ws);
      await pool.query("insert into workspaces (id, name) values ($1, 'Entity')", [ws]);
      return ws;
    },
    count: async (table, ws, where = "true") =>
      Number((await pool.query(`select count(*)::int as n from ${table} where workspace_id = $1 and ${where}`, [ws])).rows[0].n),
  };
}
