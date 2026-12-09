import type pg from "pg";

export type Finding = { table: string; check: string; detail: string };
export type IsolationFixture = (client: pg.PoolClient, workspaceId: string) => Promise<unknown>;
export type IsolationFixtures = Record<string, IsolationFixture>;
export type IsolationOptions = { schema?: string; fixtures: IsolationFixtures };

export const nonTenantAllowlist: Record<string, string> = {};

export async function tenantTables(pool: pg.Pool, schema = "public"): Promise<string[]> {
  throw new Error(`not implemented (${pool.totalCount} ${schema})`);
}

export async function checkIsolation(pool: pg.Pool, options: IsolationOptions): Promise<Finding[]> {
  throw new Error(`not implemented (${pool.totalCount} ${options.schema ?? "public"})`);
}
