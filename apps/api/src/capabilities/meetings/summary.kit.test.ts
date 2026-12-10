import { randomUUID } from "node:crypto";
import { createAiRouter, type AiRouter, type ModelProvider } from "@mycrm/ai";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import type { MeetingDeps } from "./index";

export const url = process.env.DATABASE_URL;
export const enabled = Boolean(url) || Boolean(process.env.CI);

export type Row = Record<string, unknown>;
export type Req = { task: string; system: string; user: string };
export type Role = "admin" | "member" | "viewer";
export type Member = { user: string; cookie: string };
export type Raw = { text: string; cites: number[]; quote: string };

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

export const answer = (...points: Raw[]): string => JSON.stringify({ points });
export const pt = (text: string, cites: number[], quote: string): Raw => ({ text, cites, quote });
export const GOOD = answer(pt("Budget agreed", [0], "budget is 5000 EUR"));

/** Recording fake provider: `reply` gets the call number and the request, and returns model text or an Error to throw. */
export function makeProvider(reply: (n: number, req: Req) => string | Error | Promise<string | Error>): ModelProvider & { requests: Req[] } {
  const requests: Req[] = [];
  return {
    id: "fake",
    host: "fake.invalid",
    requests,
    modelFor: (tier) => `fake-${tier}`,
    complete: async (req) => {
      const seen = { task: req.task, system: req.system, user: req.user };
      requests.push(seen);
      const out = await reply(requests.length, seen);
      if (out instanceof Error) throw out;
      return { text: out, model: req.model, usage, costMicroUsd: 0 };
    },
  };
}

export const makeAi = (provider: ModelProvider, opts: { open?: boolean } = {}): AiRouter =>
  createAiRouter({
    resolveProvider: () => Promise.resolve(provider),
    budgetGate: { check: (_ws, task) => Promise.resolve(opts.open === false ? { allow: false } : { allow: true, tier: task.tier }) },
    recorders: [],
  });

/** Every transcript carries its own id in the first segment, so a request can be tied to one transcript. */
export const callsFor = (provider: { requests: Req[] }, transcriptId: string): number =>
  provider.requests.filter((r) => r.user.includes(transcriptId)).length;

export type Kit = {
  pool: () => pg.Pool;
  app: (meetings?: MeetingDeps) => ReturnType<typeof createApp>;
  newWorkspace: () => Promise<string>;
  newUser: (ws: string, role?: Role) => Promise<string>;
  newMember: (ws: string, role?: Role) => Promise<Member>;
  owner: (sql: string, params?: unknown[]) => Promise<Row[]>;
  seed: (ws: string, opts?: { segments?: { start: number; speaker: string; text: string }[] }) => Promise<string>;
  seedSummary: (
    ws: string,
    transcriptId: string,
    row: { status: "claimed" | "done" | "held"; attempts?: number; reason?: string | null; points?: unknown[] | null; ageMinutes?: number },
  ) => Promise<void>;
  summary: (transcriptId: string) => Promise<Row | undefined>;
  asApp: (ws: string | null, user: string | null, run: (c: pg.PoolClient) => Promise<void>) => Promise<void>;
  codeOf: (c: pg.PoolClient, sql: string, params?: unknown[]) => Promise<string | undefined>;
};

/** Holds the shared advisory lock of global sweeps for the whole file: a tick over every workspace must not touch other files' rows. */
export function useSummaryDb(): Kit {
  let pool: pg.Pool;
  let lock: pg.PoolClient;
  const workspaces: string[] = [];
  const users: string[] = [];

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    lock = await pool.connect();
    await lock.query("select pg_advisory_lock(hashtext('mycrm-global-sweep'))");
  }, 120_000);

  afterAll(async () => {
    if (!pool) return;
    await lock.query("select pg_advisory_unlock(hashtext('mycrm-global-sweep'))").catch(() => undefined);
    lock.release();
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  const owner = async (sql: string, params: unknown[] = []): Promise<Row[]> => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r.rows;
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Summaries')", [ws]);
    return ws;
  };
  const newUser = async (ws: string, role: Role = "member") => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    return user;
  };
  const newMember = async (ws: string, role: Role = "member"): Promise<Member> => {
    const user = await newUser(ws, role);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  // segment starts 0, 65, 130; the first text holds the transcript id
  const seed: Kit["seed"] = async (ws, opts = {}) => {
    const id = randomUUID();
    await owner("insert into transcripts (id, workspace_id, title, format, skipped_count) values ($1, $2, 'Summary meeting', 'vtt', 0)", [id, ws]);
    const segments = opts.segments ?? [
      { start: 0, speaker: "Ana", text: `The budget is 5000 EUR ref ${id}` },
      { start: 65, speaker: "Ben", text: "Delivery starts in March" },
      { start: 130, speaker: "Ana", text: "Ben will send the contract on Friday" },
    ];
    for (const [position, s] of segments.entries()) {
      await owner(
        "insert into transcript_segments (workspace_id, transcript_id, position, speaker, start_seconds, text) values ($1, $2, $3, $4, $5, $6)",
        [ws, id, position, s.speaker, s.start, position === 0 && opts.segments ? `${s.text} ref ${id}` : s.text],
      );
    }
    return id;
  };

  const seedSummary: Kit["seedSummary"] = async (ws, transcriptId, row) => {
    await owner(
      `insert into transcript_summaries (workspace_id, transcript_id, status, reason_code, attempts, points, model, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6::jsonb, 'fake-mid', now() - make_interval(mins => $7::int), now() - make_interval(mins => $7::int))`,
      [ws, transcriptId, row.status, row.reason ?? null, row.attempts ?? 0, row.points === null || row.points === undefined ? null : JSON.stringify(row.points), row.ageMinutes ?? 0],
    );
  };

  const asApp: Kit["asApp"] = async (ws, user, run) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role mycrm_app");
      if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
      if (user) {
        await c.query("select set_config('app.user_id', $1, true)", [user]);
        await c.query("select set_config('app.actor_kind', 'person', true), set_config('app.actor_id', $1, true)", [user]);
      }
      await run(c);
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  };
  const codeOf: Kit["codeOf"] = async (c, sql, params = []) => {
    await c.query("savepoint s");
    try {
      await c.query(sql, params);
      await c.query("release savepoint s");
      return undefined;
    } catch (err) {
      await c.query("rollback to savepoint s");
      return (err as { code?: string }).code;
    }
  };

  return {
    pool: () => pool,
    app: (meetings) => createApp({ dbReady: async () => true, workspaces: { pool, session }, ...(meetings ? { meetings } : {}) }),
    newWorkspace,
    newUser,
    newMember,
    owner,
    seed,
    seedSummary,
    summary: async (transcriptId) =>
      (await owner("select status, reason_code, attempts, points, updated_at::text as updated_at from transcript_summaries where transcript_id = $1", [transcriptId]))[0],
    asApp,
    codeOf,
  };
}
