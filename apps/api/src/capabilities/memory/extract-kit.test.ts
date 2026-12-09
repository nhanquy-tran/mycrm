import { randomUUID } from "node:crypto";
import { createAiRouter, createEgressRecorder, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { withWorkspace } from "../workspaces";

export const url = process.env.DATABASE_URL;
export const enabled = Boolean(url) || Boolean(process.env.CI);

export type Req = { task: string; system: string; user: string };
export type Fact = { predicate: string; object: string; quote: string; confidence: number };

export const output = (...facts: Fact[]): string => JSON.stringify({ facts });
export const fact = (predicate: string, object: string, quote: string, confidence = 0.9): Fact => ({
  predicate,
  object,
  quote,
  confidence,
});

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** Recording fake provider: `reply` gets the call number (1-based) and returns the model text or throws. */
export function makeProvider(reply: (n: number, req: Req) => string): ModelProvider & { requests: Req[] } {
  const requests: Req[] = [];
  return {
    id: "fake",
    host: "fake.invalid",
    requests,
    modelFor: (tier) => `fake-${tier}`,
    complete: (req) => {
      const seen = { task: req.task, system: req.system, user: req.user };
      requests.push(seen);
      return Promise.resolve({ text: reply(requests.length, seen), model: req.model, usage, costMicroUsd: 0 });
    },
  };
}

export function makeAi(provider: ModelProvider, opts: { open?: boolean; pool?: pg.Pool } = {}): AiRouter {
  const pool = opts.pool;
  return createAiRouter({
    resolveProvider: () => Promise.resolve(provider),
    budgetGate: {
      check: (_ws, task) => Promise.resolve(opts.open === false ? { allow: false } : { allow: true, tier: task.tier }),
    },
    recorders: pool
      ? [createEgressRecorder({ inWorkspace: (ws, fn, actor) => withWorkspace(pool, ws, fn, actor) })]
      : [],
  });
}

// The router wraps the task input as `<data>...</data>`, or `<data-token>...</data-token>` for a guarded task.
export const wrapped = (user: string): string => {
  const open = /<data(?:-([0-9a-zA-Z]+))?>/.exec(user);
  if (!open) return "";
  const close = `</data${open[1] ? `-${open[1]}` : ""}>`;
  const end = user.lastIndexOf(close);
  return end === -1 ? "" : user.slice(open.index + open[0].length, end);
};

export type Kit = {
  pool: () => pg.Pool;
  newWorkspace: () => Promise<string>;
  contact: (ws: string, email?: string) => Promise<string>;
  rows: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
  count: (table: string, ws: string, where?: string) => Promise<number>;
  activeFacts: (ws: string, contactId: string) => Promise<Record<string, unknown>[]>;
};

export function useMemoryDb(): Kit {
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
  const rows = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as Record<string, unknown>[];
  return {
    pool: () => pool,
    rows,
    newWorkspace: async () => {
      const ws = randomUUID();
      workspaces.push(ws);
      await pool.query("insert into workspaces (id, name) values ($1, 'Extract')", [ws]);
      return ws;
    },
    contact: async (ws, email = `c-${randomUUID()}@acme.test`) =>
      String((await pool.query("insert into contacts (workspace_id, first_name, email) values ($1, 'Ana', $2) returning id", [ws, email])).rows[0].id),
    count: async (table, ws, where = "true") =>
      Number((await pool.query(`select count(*)::int as n from ${table} where workspace_id = $1 and (${where})`, [ws])).rows[0].n),
    activeFacts: (ws, contactId) =>
      rows(
        "select * from facts where workspace_id = $1 and subject_id = $2 and retired_at is null order by predicate",
        [ws, contactId],
      ),
  };
}
