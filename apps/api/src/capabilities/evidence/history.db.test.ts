import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

type Entry = Record<string, unknown> & { id: string; kind: string; value: string | null; createdAt: string };
type Page = { items: Entry[]; next: string | null };

describe.skipIf(!enabled)("value history routes (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newMember = async (role = "member") => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'History routes')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { ws, user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const aiValue = (ws: string, recordId: string, field: string, value: string | null, at: string, confidence = 0.9) =>
    pool.query(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence, created_at)
       values ($1, 'contacts', $2, $3, $4, 'message', 'msg-1', $5, 'test-model', 'extract-contact', $6, $7)`,
      [ws, recordId, field, value, `quote for ${value ?? "empty"}`, confidence, at],
    );

  const personEdit = (ws: string, recordId: string, field: string, value: string | null, editor: string | null, at: string) =>
    pool.query(
      `insert into person_edits (workspace_id, record_table, record_id, field, value, edited_by, created_at)
       values ($1, 'contacts', $2, $3, $4, $5, $6)`,
      [ws, recordId, field, value, editor, at],
    );

  const app = () => createApp({ dbReady: async () => true, workspaces: { pool, session } });
  const history = (cookie: string, recordId: string, field: string, query = "") =>
    app().request(`/records/contacts/${recordId}/fields/${field}/history${query}`, { headers: { cookie } });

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

  it("EVD-30 history merges AI values and person edits newest first", async () => {
    const m = await newMember();
    const r = randomUUID();
    await aiValue(m.ws, r, "email", "first@acme.test", "2026-12-01T10:00:00.000000Z", 0.4);
    await personEdit(m.ws, r, "email", "edited@acme.test", m.user, "2026-12-02T10:00:00.000000Z");
    await aiValue(m.ws, r, "email", "last@acme.test", "2026-12-03T10:00:00.000000Z", 0.9);
    await aiValue(m.ws, r, "phone", "555-0100", "2026-12-04T10:00:00.000000Z");

    const res = await history(m.cookie, r, "email");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Page;
    expect(body.next).toBeNull();
    expect(body.items.map((e) => [e.kind, e.value])).toEqual([
      ["ai", "last@acme.test"],
      ["person", "edited@acme.test"],
      ["ai", "first@acme.test"],
    ]);
    const [newest, edit, oldest] = body.items;
    expect(newest).toMatchObject({
      sourceType: "message",
      sourceId: "msg-1",
      quote: "quote for last@acme.test",
      model: "test-model",
      task: "extract-contact",
      confidence: 0.9,
    });
    expect(typeof newest?.confidence).toBe("number");
    expect(oldest?.confidence).toBe(0.4);
    expect(edit?.editedBy).toBe(m.user);
    for (const key of ["quote", "model", "task", "confidence"]) expect(edit).not.toHaveProperty(key);
    expect(new Date(newest?.createdAt ?? "").toISOString()).toBe("2026-12-03T10:00:00.000Z");
  });

  it("EVD-30 history pages across both tables without repeats and a bad cursor answers 400", async () => {
    const m = await newMember();
    const r = randomUUID();
    // five rows, interleaved; one pair shares a microsecond-precise time to exercise the id tie-break
    await aiValue(m.ws, r, "email", "a1", "2026-12-01T10:00:00.000001Z");
    await personEdit(m.ws, r, "email", "p1", m.user, "2026-12-01T10:00:00.000002Z");
    await aiValue(m.ws, r, "email", "a2", "2026-12-02T10:00:00.000000Z");
    await personEdit(m.ws, r, "email", "p2", null, "2026-12-02T10:00:00.000000Z");
    await aiValue(m.ws, r, "email", "a3", "2026-12-03T10:00:00.000000Z");

    const seen: Entry[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 5; i++) {
      const q: string = `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const res = await history(m.cookie, r, "email", q);
      expect(res.status).toBe(200);
      const page = (await res.json()) as Page;
      sizes.push(page.items.length);
      seen.push(...page.items);
      cursor = page.next;
      if (!cursor) break;
    }
    expect(sizes).toEqual([2, 2, 1]);
    expect(new Set(seen.map((e) => e.id)).size).toBe(5);
    const times = seen.map((e) => new Date(e.createdAt).getTime());
    expect(times).toEqual([...times].sort((x, y) => y - x));
    expect(seen.map((e) => e.value)[0]).toBe("a3");
    expect(seen.map((e) => e.value).slice(-2)).toEqual(["p1", "a1"]);

    const enc = (s: string) => encodeURIComponent(Buffer.from(s).toString("base64url"));
    const badTime = await history(m.cookie, r, "email", `?cursor=${enc(`2026-12-09 10:00:00+00|${randomUUID()}`)}`);
    expect(badTime.status).toBe(400);
    expect(await badTime.json()).toEqual({ error: "invalid_cursor" });
    const badId = await history(m.cookie, r, "email", `?cursor=${enc("2026-12-09T10:00:00.000000Z|nope")}`);
    expect(badId.status).toBe(400);
    expect(await badId.json()).toEqual({ error: "invalid_cursor" });
  });

  it("EVD-32 a viewer reads a history", async () => {
    const v = await newMember("viewer");
    const r = randomUUID();
    await aiValue(v.ws, r, "email", "ana@acme.test", "2026-12-01T10:00:00.000000Z");
    const res = await history(v.cookie, r, "email");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Page;
    expect(body.items.map((e) => e.value)).toEqual(["ana@acme.test"]);
  });

  it("EVD-33 another workspace's values and a record with none give an empty page", async () => {
    const a = await newMember();
    const b = await newMember();
    const r = randomUUID();
    await aiValue(b.ws, r, "email", "secret@b.test", "2026-12-01T10:00:00.000000Z");
    await personEdit(b.ws, r, "email", "edited@b.test", b.user, "2026-12-02T10:00:00.000000Z");

    for (const record of [r, randomUUID()]) {
      const res = await history(a.cookie, record, "email");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ items: [], next: null });
    }
    const mine = await history(b.cookie, r, "email");
    expect(((await mine.json()) as Page).items).toHaveLength(2);
  });

  it("EVD-38 a value stored under firstName is found by that key and not by the column name", async () => {
    const m = await newMember();
    const r = randomUUID();
    await aiValue(m.ws, r, "firstName", "Ana", "2026-12-01T10:00:00.000000Z");
    await personEdit(m.ws, r, "firstName", "Anna", m.user, "2026-12-02T10:00:00.000000Z");

    const found = await history(m.cookie, r, "firstName");
    expect(found.status).toBe(200);
    expect(((await found.json()) as Page).items.map((e) => e.value)).toEqual(["Anna", "Ana"]);

    const column = await history(m.cookie, r, "first_name");
    expect(column.status).toBe(404);
    expect(await column.json()).toEqual({ error: "not_found" });
  });
});
