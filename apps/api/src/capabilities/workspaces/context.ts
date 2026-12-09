/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
import type pg from "pg";

export type WorkspaceRole = "admin" | "member" | "viewer";

export async function withWorkspace<T>(
  _pool: pg.Pool,
  _workspaceId: string,
  _fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  throw new Error("not implemented");
}

export async function withAppRole<T>(_pool: pg.Pool, _fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  throw new Error("not implemented");
}
