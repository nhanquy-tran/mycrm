import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { pgEvidenceStore } from "./store";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!enabled)("transcript quote start second (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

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

  it("MTG-37 a transcript quote returns its start second and old rows return null", async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Start seconds')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    const cookie = made.cookie.split(";")[0] ?? "";

    const recordId = randomUUID();
    const store = pgEvidenceStore(pool);
    const base = {
      recordTable: "contacts",
      recordId,
      value: "CTO",
      quote: "we hired a CTO",
      model: "test-model",
      task: "extract",
      confidence: 0.9,
    };
    await store.insertValue(ws, { ...base, field: "title", sourceType: "transcript", sourceId: randomUUID(), startSeconds: 754 });
    // an older row written without the column
    await pool.query(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', 'a@x.test', 'message', 'a@x.test:m1', 'mail quote', 'test-model', 'extract', 0.9)`,
      [ws, recordId],
    );

    const app = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    const value = async (field: string) => {
      const res = await app.request(`/evidence/value?recordTable=contacts&recordId=${recordId}&field=${field}`, { headers: { cookie } });
      expect(res.status).toBe(200);
      return ((await res.json()) as { value: Record<string, unknown> }).value;
    };
    const history = async (field: string) => {
      const res = await app.request(`/records/contacts/${recordId}/fields/${field}/history`, { headers: { cookie } });
      expect(res.status).toBe(200);
      return ((await res.json()) as { items: Record<string, unknown>[] }).items;
    };

    expect((await value("title")).startSeconds).toBe(754);
    expect((await value("email")).startSeconds).toBeNull();
    expect((await history("title")).find((e) => e.kind === "ai")?.startSeconds).toBe(754);
    expect((await history("email")).find((e) => e.kind === "ai")?.startSeconds).toBeNull();

    const before = Number((await pool.query("select count(*)::int as n from field_values where workspace_id = $1", [ws])).rows[0]?.n);
    const failure = await store
      .insertValue(ws, { ...base, field: "phone", sourceType: "transcript", sourceId: randomUUID(), startSeconds: -1 })
      .then(() => undefined, (e: unknown) => (e as { code?: string }).code);
    expect(failure).toBe("23514");
    const after = Number((await pool.query("select count(*)::int as n from field_values where workspace_id = $1", [ws])).rows[0]?.n);
    expect(after).toBe(before);
  });
});
