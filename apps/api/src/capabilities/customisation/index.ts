import type { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";

export const customisationRoutes: (pool: pg.Pool) => Hono<AppEnv> = () => {
  throw new Error("customisationRoutes: not implemented");
};

export const moveCustomValues: (client: pg.PoolClient, object: string, fromId: string, toId: string) => Promise<void> = () => {
  throw new Error("moveCustomValues: not implemented");
};
