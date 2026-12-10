import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { getWorkspacePlanWith } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("plans in-session read (database)", () => {
  let pool: pg.Pool;
  const a = randomUUID();
  const b = randomUUID();

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query("insert into workspaces (id, name, plan) values ($1, 'Plan with A', 'pro'), ($2, 'Plan with B', 'team')", [a, b]);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [[a, b]]);
    await pool.end();
  });

  it("PLN-33 the client form reads inside the caller's transaction", async () => {
    let connects = 0;
    const begins: string[] = [];
    const counting = new Proxy(pool, {
      get(target, prop) {
        if (prop === "connect") {
          return async () => {
            connects += 1;
            const client = await target.connect();
            return new Proxy(client, {
              get(t, p) {
                if (p === "query") {
                  return (...args: unknown[]) => {
                    const first = args[0];
                    const text = typeof first === "string" ? first : "";
                    if (/^\s*(begin|start transaction)/i.test(text)) begins.push(text);
                    return (t.query as (...x: unknown[]) => unknown).apply(t, args);
                  };
                }
                const value: unknown = Reflect.get(t, p);
                return typeof value === "function" ? (value as (...x: unknown[]) => unknown).bind(t) : value;
              },
            });
          };
        }
        const value: unknown = Reflect.get(target, prop);
        return typeof value === "function" ? (value as (...x: unknown[]) => unknown).bind(target) : value;
      },
    });

    const plan = await withWorkspace(counting, a, (client) => getWorkspacePlanWith(client));
    expect(plan).toBe("pro");
    expect(connects).toBe(1);
    expect(begins).toHaveLength(1);

    const failing = {
      query: async () => {
        throw new Error("read failed");
      },
    } as unknown as pg.PoolClient;
    await expect(getWorkspacePlanWith(failing)).rejects.toThrow("read failed");
  });
});
