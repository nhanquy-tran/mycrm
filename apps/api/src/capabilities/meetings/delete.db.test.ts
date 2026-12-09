import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Role = "admin" | "member" | "viewer";
type Member = { user: string; cookie: string };

describe.skipIf(!enabled)("transcript delete (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Transcript delete')", [ws]);
    return ws;
  };
  const newMember = async (ws: string, role: Role = "member"): Promise<Member> => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };
  const owner = async (sql: string, params: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query(sql, params);
      await c.query("commit");
      return r.rows as Record<string, unknown>[];
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };
  // a null uploader is a transcript whose uploader was removed
  const transcript = async (ws: string, uploadedBy: string | null): Promise<string> => {
    const id = String(
      (
        await owner(
          "insert into transcripts (workspace_id, uploaded_by, title, format, skipped_count) values ($1, $2, 'Kickoff', 'vtt', 0) returning id",
          [ws, uploadedBy],
        )
      )[0]?.id,
    );
    await owner(
      "insert into transcript_segments (workspace_id, transcript_id, position, speaker, start_seconds, text) values ($1, $2, 0, 'Ana', 0, 'Hello')",
      [ws, id],
    );
    return id;
  };
  const present = async (id: string) => ({
    transcript: Number((await owner("select count(*)::int as n from transcripts where id = $1", [id]))[0]?.n),
    segments: Number((await owner("select count(*)::int as n from transcript_segments where transcript_id = $1", [id]))[0]?.n),
  });
  const remove = (a: ReturnType<typeof createApp>, who: Member | null, id: string) =>
    a.request(`/transcripts/${id}`, { method: "DELETE", headers: who ? { cookie: who.cookie } : {} });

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

  it("MTG-20 uploader and admin delete, other members cannot", async () => {
    const ws = await newWorkspace();
    const other = await newWorkspace();
    const u = await newMember(ws);
    const v = await newMember(ws);
    const z = await newMember(ws, "admin");
    const viewer = await newMember(ws, "viewer");
    const otherMember = await newMember(other);
    const t1 = await transcript(ws, u.user);
    const t2 = await transcript(ws, u.user);
    const t3 = await transcript(ws, null);
    const t4 = await transcript(ws, u.user);
    const foreign = await transcript(other, otherMember.user);
    const a = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    const gone = { transcript: 0, segments: 0 };
    const kept = { transcript: 1, segments: 1 };

    expect((await remove(a, u, t1)).status).toBe(204);
    expect(await present(t1)).toEqual(gone);
    expect((await remove(a, z, t2)).status).toBe(204);
    expect(await present(t2)).toEqual(gone);

    expect((await remove(a, v, t3)).status).toBe(403);
    expect((await remove(a, u, t3)).status).toBe(403);
    expect(await present(t3)).toEqual(kept);
    expect((await remove(a, z, t3)).status).toBe(204);
    expect(await present(t3)).toEqual(gone);

    expect((await remove(a, viewer, t4)).status).toBe(403);
    expect(await present(t4)).toEqual(kept);

    expect((await remove(a, u, randomUUID())).status).toBe(404);
    expect((await remove(a, u, "abc")).status).toBe(404);
    expect((await remove(a, u, foreign)).status).toBe(404);
    expect((await remove(a, null, t4)).status).toBe(401);
    expect(await present(foreign)).toEqual(kept);

    const failing = createApp({
      dbReady: async () => true,
      workspaces: { pool, session },
      meetings: {
        deleteTranscript: async () => {
          throw new Error("store down");
        },
      },
    });
    const res = await remove(failing, u, t4);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(await present(t4)).toEqual(kept);
  });
});
