import { randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { runPlanSet } from "./cli";

function fakePool(fail: boolean) {
  const calls: string[] = [];
  let ended = false;
  const boom = () => new Error("connect postgres://u:secret@db/x failed: select 1");
  const client = {
    query: async (sql: string) => {
      calls.push(sql);
      if (fail) throw boom();
      return { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  };
  const pool = {
    query: client.query,
    connect: async () => {
      calls.push("connect");
      if (fail) throw boom();
      return client;
    },
    end: async () => {
      ended = true;
    },
    on: () => undefined,
  } as unknown as pg.Pool;
  return { pool, calls, ended: () => ended };
}

const env = { DATABASE_URL: "postgres://u:secret@db/x" };

describe("plan:set command", () => {
  it("PLN-10 bad arguments are refused before any query", async () => {
    for (const argv of [[], ["not-a-uuid", "pro"], [randomUUID(), "gold"]]) {
      const f = fakePool(false);
      const lines: string[] = [];
      const code = await runPlanSet(argv, { env, log: (l) => lines.push(l), createPool: () => f.pool });
      expect(code).toBe(1);
      expect(lines.join("\n").toLowerCase()).toContain("usage");
      expect(f.calls).toEqual([]);
    }
  });

  it("PLN-12 database failure exits 1", async () => {
    const f = fakePool(true);
    const lines: string[] = [];
    const code = await runPlanSet([randomUUID(), "pro"], { env, log: (l) => lines.push(l), createPool: () => f.pool });
    const out = lines.join("\n");
    expect(code).toBe(1);
    expect(out).not.toContain("secret");
    expect(out).not.toContain("postgres://");
    expect(out.toLowerCase()).not.toContain("select");
    expect(out.toLowerCase()).not.toMatch(/\b(done|updated|set to)\b/);
    expect(f.ended()).toBe(true);
  });
});
