import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type Row = Record<string, unknown>;

describe.skipIf(!enabled)("transcript storage (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Transcripts')", [ws]);
    return ws;
  };
  const newUser = async (ws: string) => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    return user;
  };

  // owner-side statements run as the system so the audit trigger accepts them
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
  const transcript = async (ws: string, uploadedBy: string | null, dealId: string | null = null): Promise<string> => {
    const rows = await owner(
      "insert into transcripts (workspace_id, uploaded_by, title, format, skipped_count, deal_id) values ($1, $2, 'Kickoff', 'vtt', 0, $3) returning id",
      [ws, uploadedBy, dealId],
    );
    const id = String(rows[0]?.id);
    await owner(
      "insert into transcript_segments (workspace_id, transcript_id, position, speaker, start_seconds, text) values ($1, $2, 0, 'Ana', 0, 'Hello')",
      [ws, id],
    );
    return id;
  };
  const count = async (sql: string, params: unknown[]) => Number((await owner(sql, params))[0]?.n);

  // a transaction as mycrm_app that is always rolled back
  const asApp = async (ws: string | null, user: string | null, run: (c: pg.PoolClient) => Promise<void>) => {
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
  const codeOf = async (c: pg.PoolClient, sql: string, params: unknown[] = []): Promise<string | undefined> => {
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
  const insertTranscript = (ws: string, uploadedBy: string): [string, unknown[]] => [
    "insert into transcripts (workspace_id, uploaded_by, title, format, skipped_count) values ($1, $2, 'New', 'vtt', 0)",
    [ws, uploadedBy],
  ];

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

  it("MTG-13 another workspace and no workspace see and change nothing", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const ua = await newUser(a);
    const ub = await newUser(b);
    const ta = await transcript(a, ua);
    const tb = await transcript(b, ub);

    await asApp(a, ua, async (c) => {
      expect((await c.query("select id from transcripts")).rows).toEqual([{ id: ta }]);
      expect((await c.query("select transcript_id from transcript_segments")).rows).toEqual([{ transcript_id: ta }]);
      expect(await codeOf(c, ...insertTranscript(b, ua))).toBe("42501");
      expect(await codeOf(c, "update transcripts set title = 'Changed'")).toBe("42501");
    });
    await asApp(b, ub, async (c) => {
      expect((await c.query("select id from transcripts")).rows).toEqual([{ id: tb }]);
      expect((await c.query("select transcript_id from transcript_segments")).rows).toEqual([{ transcript_id: tb }]);
    });
    await asApp(null, ua, async (c) => {
      expect((await c.query("select id from transcripts")).rows).toEqual([]);
      expect((await c.query("select id from transcript_segments")).rows).toEqual([]);
      expect(await codeOf(c, ...insertTranscript(a, ua))).toBe("42501");
    });

    const flags = await owner(
      "select relname, relrowsecurity, relforcerowsecurity from pg_class where relname in ('transcripts', 'transcript_segments') order by relname",
    );
    expect(flags).toEqual([
      { relname: "transcript_segments", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "transcripts", relrowsecurity: true, relforcerowsecurity: true },
    ]);
    expect(await count("select count(*)::int as n from transcripts where title = 'Kickoff' and workspace_id = any($1)", [[a, b]])).toBe(2);
  });

  it("MTG-17 a deleted deal leaves the transcript with no deal", async () => {
    const ws = await newWorkspace();
    const user = await newUser(ws);
    const deal = String((await owner("insert into deals (workspace_id, name) values ($1, 'Acme') returning id", [ws]))[0]?.id);
    const id = await transcript(ws, user, deal);
    expect((await owner("select deal_id from transcripts where id = $1", [id]))[0]?.deal_id).toBe(deal);

    await owner("delete from deals where id = $1", [deal]);

    expect(await owner("select deal_id from transcripts where id = $1", [id])).toEqual([{ deal_id: null }]);
    expect(await count("select count(*)::int as n from transcript_segments where transcript_id = $1", [id])).toBe(1);
  });

  it("MTG-22 updates and a forged uploader are refused", async () => {
    const ws = await newWorkspace();
    const user = await newUser(ws);
    const other = await newUser(ws);
    const deal = String((await owner("insert into deals (workspace_id, name) values ($1, 'Acme') returning id", [ws]))[0]?.id);
    const id = await transcript(ws, user);

    await asApp(ws, user, async (c) => {
      expect(await codeOf(c, "update transcripts set uploaded_by = $1 where id = $2", [other, id])).toBe("42501");
      expect(await codeOf(c, "update transcripts set deal_id = $1 where id = $2", [deal, id])).toBe("42501");
      expect(await codeOf(c, "update transcript_segments set text = 'Changed' where transcript_id = $1", [id])).toBe("42501");
      // the policy refuses an uploader other than the session user
      expect(await codeOf(c, ...insertTranscript(ws, other))).toBe("42501");
    });

    expect(await owner("select uploaded_by, deal_id from transcripts where id = $1", [id])).toEqual([{ uploaded_by: user, deal_id: null }]);
    expect(await owner("select text from transcript_segments where transcript_id = $1", [id])).toEqual([{ text: "Hello" }]);
    expect(await count("select count(*)::int as n from transcripts where workspace_id = $1", [ws])).toBe(1);
  });
});
