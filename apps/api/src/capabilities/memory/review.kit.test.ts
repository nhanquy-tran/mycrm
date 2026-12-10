import { randomUUID } from "node:crypto";
import type { ModelProvider } from "@mycrm/ai";
import type pg from "pg";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { makeAi } from "./extract.kit.test";
import type { AiRouter } from "@mycrm/ai";

export const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

export type Change = { section: string; body: string; factIds: string[] };
export const reply = (...changes: Change[]): string => JSON.stringify({ changes });

/** UTC Monday of the week holding `now`, as yyyy-mm-dd (a Sunday goes back six days). */
export function weekStart(now: Date = new Date()): string {
  const day = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - day)).toISOString().slice(0, 10);
}

export type Seeded = { id: string; quote: string; object: string };

export type ReviewKit = {
  addUser: (ws: string, role: "admin" | "member" | "viewer") => Promise<{ user: string; cookie: string }>;
  seedFact: (
    ws: string,
    contact: string,
    predicate: string,
    over?: { daysAgo?: number; retired?: boolean; object?: string }
  ) => Promise<Seeded>;
  setLevel: (ws: string, level: string) => Promise<void>;
  insertReview: (ws: string, over?: { status?: string; attempts?: number; startedMinutesAgo?: number; finishedMinutesAgo?: number | null; week?: string }) => Promise<void>;
  reviews: (ws: string) => Promise<Record<string, unknown>[]>;
  proposals: (ws: string) => Promise<Record<string, unknown>[]>;
  seedPlaybook: (ws: string, section: string, version: number, body: string) => Promise<void>;
  playbook: (ws: string, section: string) => Promise<Record<string, unknown>[]>;
  app: (pool: pg.Pool, ai?: AiRouter) => ReturnType<typeof createApp>;
};

export function makeReviewKit(getPool: () => pg.Pool, users: string[]): ReviewKit {
  const rows = async (sql: string, params: unknown[]) => (await getPool().query(sql, params)).rows as Record<string, unknown>[];
  return {
    addUser: async (ws, role) => {
      const user = randomUUID();
      users.push(user);
      await getPool().query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
      await getPool().query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
      const made = await withWorkspace(getPool(), ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
      return { user, cookie: made.cookie.split(";")[0] ?? "" };
    },
    seedFact: async (ws, contact, predicate, over = {}) => {
      const object = over.object ?? `object-${randomUUID()}`;
      const quote = `quote-${randomUUID()}`;
      const ev = await getPool().query(
        `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
         values ($1, 'contacts', $2, $3, $4, 'message', $5, $6, 'fake-small', 'memory.extract', 0.9) returning id`,
        [ws, contact, `fact:${predicate}`, object, `msg-${randomUUID()}`, quote],
      );
      const days = over.daysAgo ?? 1;
      const f = await getPool().query(
        `insert into facts (workspace_id, subject_type, subject_id, predicate, object, valid_from, valid_to, retired_at, recorded_at, source, evidence_id)
         values ($1, 'contacts', $2, $3, $4, now() - ($5 || ' days')::interval, $6, $6, now() - ($5 || ' days')::interval, 'ai', $7) returning id`,
        [ws, contact, predicate, object, String(days), over.retired ? new Date() : null, ev.rows[0].id],
      );
      return { id: String(f.rows[0].id), quote, object };
    },
    setLevel: async (ws, level) => {
      await getPool().query(
        "insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'settings', $2) on conflict (workspace_id, action_class) do update set level = $2",
        [ws, level],
      );
    },
    insertReview: async (ws, over = {}) => {
      const c = await getPool().connect();
      try {
        await c.query("begin");
        await c.query("select set_config('app.actor_kind', 'system', true)");
        await c.query(
          `insert into memory_reviews (workspace_id, week_start, status, attempts, proposed, started_at, finished_at)
           values ($1, $2, $3, $4, 0, now() - ($5 || ' minutes')::interval,
                   case when $6::int is null then null else now() - ($6::int || ' minutes')::interval end)`,
          [ws, over.week ?? weekStart(), over.status ?? "running", over.attempts ?? 1, String(over.startedMinutesAgo ?? 0), over.finishedMinutesAgo ?? null],
        );
        await c.query("commit");
      } catch (e) {
        await c.query("rollback");
        throw e;
      } finally {
        c.release();
      }
    },
    reviews: (ws) => rows("select * from memory_reviews where workspace_id = $1 order by week_start", [ws]),
    proposals: (ws) =>
      rows(
        "select id, status, action_class, summary, payload, source_type, source_id, evidence_quote, dedupe_key from proposals where workspace_id = $1 order by created_at, id",
        [ws],
      ),
    seedPlaybook: async (ws, section, version, body) => {
      const c = await getPool().connect();
      try {
        await c.query("begin");
        await c.query("select set_config('app.actor_kind', 'system', true)");
        await c.query("insert into playbook_versions (workspace_id, section, version, body, source) values ($1, $2, $3, $4, 'seed')", [ws, section, version, body]);
        await c.query("commit");
      } finally {
        c.release();
      }
    },
    playbook: (ws, section) =>
      rows("select version, body, source, actor_id from playbook_versions where workspace_id = $1 and section = $2 order by version", [ws, section]),
    app: (pool, ai) => createApp({ dbReady: async () => true, workspaces: { pool, session: sessionConfig }, memory: { pool, ...(ai ? { ai } : {}) } }),
  };
}

/** Provider whose calls wait on `release` and then fail (or answer), so a test can act during the call. */
export function makeGatedProvider(outcome: "fail" | string): ModelProvider & { requests: { user: string }[]; release: () => void } {
  const requests: { user: string }[] = [];
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    id: "fake",
    host: "fake.invalid",
    requests,
    release: () => open(),
    modelFor: (tier) => `fake-${tier}`,
    complete: async (req) => {
      requests.push({ user: req.user });
      await gate;
      if (outcome === "fail") throw new Error("provider down");
      return { text: outcome, model: req.model, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 0 };
    },
  };
}

export { makeAi };
