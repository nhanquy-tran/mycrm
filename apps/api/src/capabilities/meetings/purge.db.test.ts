import { randomBytes, randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import { encryptSecret } from "@mycrm/shared/secrets";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { mailboxDataImpact, purgeMailboxData } from "../capture";
import { removeProposalQuotes } from "../decisions";
import { removeQuotesForSources } from "../evidence";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const PUBLIC_URL = "http://localhost:8090";
const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL });
const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
const CAL = "https://www.googleapis.com/auth/calendar.readonly";

type Row = Record<string, unknown>;

describe.skipIf(!enabled)("transcripts and mailbox disconnect (database)", () => {
  let pool: pg.Pool;
  const key = randomBytes(32);
  const workspaces: string[] = [];
  const users: string[] = [];

  const revokeStub = (async () => new Response("{}", { status: 200 })) as typeof fetch;
  const realPurge = (client: pg.PoolClient, workspaceId: string, accountEmail: string) =>
    purgeMailboxData(client, workspaceId, accountEmail, { evidence: removeQuotesForSources, decisions: removeProposalQuotes });
  const app = (purge: typeof realPurge = realPurge) =>
    createApp({
      dbReady: async () => true,
      workspaces: { pool, session: sessionConfig },
      connections: {
        pool,
        session: sessionConfig,
        encryptionKey: key,
        google: { config: { clientId: "client-123.apps.googleusercontent.com", clientSecret: "shh", publicUrl: PUBLIC_URL }, fetch: revokeStub },
        purgeMailboxData: purge,
        mailboxDataImpact,
      },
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
    await pool.query("insert into workspaces (id, name) values ($1, 'Transcript purge')", [ws]);
    return ws;
  };
  const newMember = async (ws: string) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };
  const connection = (ws: string, user: string, email: string) =>
    owner(
      `insert into mailbox_connections (workspace_id, user_id, provider, account_email, scopes, refresh_token_ciphertext)
       values ($1, $2, 'google', $3, array[$4, $5], $6)`,
      [ws, user, email, GMAIL, CAL, encryptSecret(key, "rt-old", `mailbox-refresh-token:${ws}:${user}`)],
    );
  const event = async (ws: string, email: string) =>
    String(
      (
        await owner(
          `insert into capture_calendar_events (workspace_id, account_email, source_id, status, summary, starts_at, ends_at)
           values ($1, $2, $3, 'confirmed', 'Standup', '2026-12-01T09:00:00Z', '2026-12-01T10:00:00Z') returning id`,
          [ws, email, randomUUID()],
        )
      )[0]?.id,
    );
  const transcript = async (ws: string, eventId: string | null): Promise<string> => {
    const id = String(
      (
        await owner(
          "insert into transcripts (workspace_id, title, format, skipped_count, calendar_event_id) values ($1, 'Standup', 'vtt', 0, $2) returning id",
          [ws, eventId],
        )
      )[0]?.id,
    );
    await owner(
      "insert into transcript_segments (workspace_id, transcript_id, position, speaker, start_seconds, text) values ($1, $2, 0, 'Ana', 0, 'Hello')",
      [ws, id],
    );
    return id;
  };
  const quote = (ws: string, sourceId: string) =>
    owner(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'title', 'CTO', 'transcript', $3, 'I am the CTO', 'test-model', 'extract', 0.8)`,
      [ws, randomUUID(), sourceId],
    );
  const present = async (id: string) => ({
    transcript: Number((await owner("select count(*)::int as n from transcripts where id = $1", [id]))[0]?.n),
    segments: Number((await owner("select count(*)::int as n from transcript_segments where transcript_id = $1", [id]))[0]?.n),
    quotes: Number((await owner("select count(*)::int as n from field_values where source_type = 'transcript' and source_id = $1", [id]))[0]?.n),
  });
  const del = (a: ReturnType<typeof app>, cookie: string) =>
    a.request("/connections/google?confirm=true", { method: "DELETE", headers: { cookie } });

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
    await pool.end();
  });

  it("MTG-19 disconnect deletes only the purged account's linked transcripts", async () => {
    const ws = await newWorkspace();
    const other = await newWorkspace();
    const u = await newMember(ws);
    await connection(ws, u.user, "a@x.com");
    const e1 = await event(ws, "a@x.com");
    const eb = await event(ws, "b@x.com");
    const eOther = await event(other, "a@x.com");
    const t1 = await transcript(ws, e1);
    const t2 = await transcript(ws, null);
    const t3 = await transcript(ws, eb);
    const tOther = await transcript(other, eOther);
    for (const id of [t1, t2, t3]) await quote(ws, id);
    await quote(other, tOther);
    const one = { transcript: 1, segments: 1, quotes: 1 };

    // a disconnect that fails after the purge ran rolls everything back, T1 included
    const failing = app(async (client, workspaceId, accountEmail) => {
      await realPurge(client, workspaceId, accountEmail);
      throw new Error("purge broke");
    });
    expect((await del(failing, u.cookie)).status).toBe(503);
    expect(await present(t1)).toEqual(one);

    const res = await del(app(), u.cookie);
    expect(res.status).toBe(200);
    expect(await present(t1)).toEqual({ transcript: 0, segments: 0, quotes: 0 });
    expect(await present(t2)).toEqual(one);
    expect(await present(t3)).toEqual(one);
    expect(await present(tOther)).toEqual(one);
  });
});
