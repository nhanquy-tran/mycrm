import { databaseEnabled, databaseUrl, useDatabase as useTestDatabase } from "@mycrm/db/testing";
import type pg from "pg";

export const url = databaseUrl;
export const enabled = databaseEnabled;

export type Kit = {
  pool: () => pg.Pool;
  newWorkspace: () => Promise<string>;
  count: (table: string, ws: string, where?: string) => Promise<number>;
};

export function useDatabase(): Kit {
  const db = useTestDatabase({ workspaceName: "Entity" });
  return {
    pool: () => db.pool,
    newWorkspace: () => db.newWorkspace(),
    count: (table, ws, where = "true") => db.count(`select count(*)::int as n from ${table} where workspace_id = $1 and ${where}`, [ws]),
  };
}
