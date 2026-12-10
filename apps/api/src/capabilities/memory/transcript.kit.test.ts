import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { createApp } from "../../app";
import type { MeetingDeps } from "../meetings";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { registerFactHandler } from "./index";
import { useMemoryDb, type Kit } from "./extract.kit.test";

export type Row = Record<string, unknown>;
export type Seg = { start: number; speaker: string; text: string };
export type Member = { user: string; cookie: string };
export type TFact = { contact: number; predicate: string; object: string; segment: number; quote: string; confidence: number };

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

// positions 0..3 start at 0, 40, 75.6 and 120.2 seconds
export const SEGS: Seg[] = [
  { start: 0, speaker: "Host", text: "Thanks everyone for joining the call today" },
  { start: 40, speaker: "Ann", text: "I joined Acme last year as Operations Manager" },
  { start: 75.6, speaker: "Ben", text: "We need two seats to start with" },
  { start: 120.2, speaker: "Ann", text: "As I said, our budget is 40k and we decide in May" },
];

export const tfact = (contact: number, predicate: string, object: string, segment: number, quote: string, confidence = 0.9): TFact => ({
  contact,
  predicate,
  object,
  segment,
  quote,
  confidence,
});
export const reply = (...facts: TFact[]): string => JSON.stringify({ facts });
// "budget is 40k" starts at offset 15 of segment 3 ("As I said, our " is 15 characters) and is 13 characters long
export const BUDGET = tfact(0, "budget", "40k", 3, "budget is 40k");

export type TranscriptKit = Kit & {
  owner: (sql: string, params?: unknown[]) => Promise<Row[]>;
  member: (ws: string, role?: "admin" | "member" | "viewer") => Promise<Member>;
  autonomy: (ws: string, level: "off" | "suggest" | "do_and_tell") => Promise<void>;
  named: (ws: string, email: string, first: string) => Promise<string>;
  seed: (ws: string, opts?: { segments?: Seg[]; attendees?: string[] }) => Promise<{ id: string; eventId: string | null }>;
  /** A transcript whose event attendees are new contacts; `contacts` is sorted by id, the order the extraction numbers them. */
  setup: (ws: string, opts?: { names?: string[]; segments?: Seg[] }) => Promise<{ id: string; eventId: string; contacts: string[]; emails: string[] }>;
  app: (meetings?: MeetingDeps) => ReturnType<typeof createApp>;
  proposals: (ws: string) => Promise<Row[]>;
  decide: (app: ReturnType<typeof createApp>, who: Member, id: string, mode: "approve" | "reject") => Promise<{ status: number; body: Row }>;
  asApp: (ws: string | null, run: (c: pg.PoolClient) => Promise<void>) => Promise<void>;
};

export function useTranscriptDb(): TranscriptKit {
  const kit = useMemoryDb();
  const users: string[] = [];
  beforeAll(() => registerFactHandler());
  afterAll(async () => {
    if (users.length > 0) await kit.pool().query("delete from users where id = any($1)", [users]);
  });

  const owner: TranscriptKit["owner"] = async (sql, params = []) => {
    const c = await kit.pool().connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r.rows as Row[];
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const named: TranscriptKit["named"] = async (ws, email, first) =>
    String((await owner("insert into contacts (workspace_id, first_name, email) values ($1, $2, $3) returning id", [ws, first, email]))[0]?.id);

  const seed: TranscriptKit["seed"] = async (ws, opts = {}) => {
    let eventId: string | null = null;
    if (opts.attendees) {
      eventId = randomUUID();
      await owner(
        `insert into capture_calendar_events (id, workspace_id, account_email, source_id, status, summary, starts_at, ends_at, attendees)
         values ($1, $2, 'owner@acme.test', $3, 'confirmed', 'Call', now(), now() + interval '1 hour', $4)`,
        [eventId, ws, `ev-${eventId}`, opts.attendees],
      );
    }
    const id = randomUUID();
    await owner("insert into transcripts (id, workspace_id, title, format, skipped_count, calendar_event_id) values ($1, $2, 'Facts meeting', 'vtt', 0, $3)", [id, ws, eventId]);
    for (const [position, s] of (opts.segments ?? SEGS).entries()) {
      await owner(
        "insert into transcript_segments (workspace_id, transcript_id, position, speaker, start_seconds, text) values ($1, $2, $3, $4, $5, $6)",
        [ws, id, position, s.speaker, s.start, s.text],
      );
    }
    return { id, eventId };
  };

  return {
    ...kit,
    owner,
    named,
    seed,
    member: async (ws, role = "member") => {
      const user = randomUUID();
      users.push(user);
      await kit.pool().query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
      await kit.pool().query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
      const made = await withWorkspace(kit.pool(), ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
      return { user, cookie: made.cookie.split(";")[0] ?? "" };
    },
    autonomy: async (ws, level) => {
      await kit.pool().query("insert into autonomy_settings (workspace_id, action_class, level) values ($1, 'internal_write', $2)", [ws, level]);
    },
    setup: async (ws, opts = {}) => {
      const names = opts.names ?? ["Ann"];
      const emails = names.map((n) => `${n.toLowerCase()}-${randomUUID().slice(0, 8)}@acme.test`);
      const ids: string[] = [];
      for (const [i, n] of names.entries()) ids.push(await named(ws, emails[i] ?? "", n));
      const made = await seed(ws, { attendees: emails.map((e) => e.toUpperCase()), ...(opts.segments ? { segments: opts.segments } : {}) });
      return { id: made.id, eventId: made.eventId ?? "", contacts: [...ids].sort(), emails };
    },
    app: (meetings) =>
      createApp({
        dbReady: async () => true,
        workspaces: { pool: kit.pool(), session },
        ...(meetings ? { meetings } : {}),
      }),
    proposals: (ws) =>
      owner(
        "select id, status, payload, payload::text as payload_text, evidence_quote, reject_reason, source_type, source_id, quote_removed_at, dedupe_key from proposals where workspace_id = $1 order by created_at, id",
        [ws],
      ),
    decide: async (app, who, id, mode) => {
      const res = await app.request(`/proposals/${id}/${mode}`, { method: "POST", headers: { cookie: who.cookie, "content-type": "application/json" } });
      return { status: res.status, body: (await res.json()) as Row };
    },
    asApp: async (ws, run) => {
      const c = await kit.pool().connect();
      try {
        await c.query("begin");
        await c.query("set local role mycrm_app");
        if (ws) await c.query("select set_config('app.workspace_id', $1, true)", [ws]);
        await run(c);
      } finally {
        await c.query("rollback").catch(() => undefined);
        c.release();
      }
    },
  };
}
