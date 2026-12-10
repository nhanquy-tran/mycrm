import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { removeQuotesForSources } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

describe.skipIf(!enabled)("evidence routes (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newMember = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Evidence routes')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { ws, cookie: made.cookie.split(";")[0] ?? "" };
  };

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

  it("CAP-76 the value routes answer a null quote after removal", async () => {
    const a = await newMember();
    const recordId = randomUUID();
    const m1Source = "a@x.test:msg1";
    const m1Uuid = randomUUID();
    const seed = (value: string, sourceId: string, quote: string, at: string) =>
      pool.query(
        `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence, created_at)
         values ($1, 'contacts', $2, 'email', $3, 'message', $4, $5, 'test-model', 'extract-contact', 0.9, $6)`,
        [a.ws, recordId, value, sourceId, quote, at],
      );
    await seed("older@example.com", "a@x.test:msg2", "quote from m2", "2026-12-01T10:00:00Z");
    await seed("newer@example.com", m1Source, "quote from m1", "2026-12-02T10:00:00Z");
    await withWorkspace(pool, a.ws, (c) => removeQuotesForSources(c, [m1Source, m1Uuid]), { kind: "system", id: null });

    const app = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    const query = `recordTable=contacts&recordId=${recordId}&field=email`;

    const one = await app.request(`/evidence/value?${query}`, { headers: { cookie: a.cookie } });
    expect(one.status).toBe(200);
    expect(((await one.json()) as { value: Record<string, unknown> }).value).toMatchObject({
      value: "newer@example.com",
      model: "test-model",
      task: "extract-contact",
      confidence: 0.9,
      quote: null,
      quoteRemoved: true,
    });

    const many = await app.request(`/evidence/values?${query}`, { headers: { cookie: a.cookie } });
    expect(many.status).toBe(200);
    const body: unknown = await many.json();
    const list = (Array.isArray(body) ? body : Object.values(body as Record<string, unknown>).find(Array.isArray)) as Record<string, unknown>[];
    expect(list.map((r) => r.value)).toEqual(["newer@example.com", "older@example.com"]);
    expect(list[0]).toMatchObject({ quote: null, quoteRemoved: true, model: "test-model", confidence: 0.9 });
    expect(list[1]).toMatchObject({ quote: "quote from m2", quoteRemoved: false });
  });

  it("EVD-53 a value written to the ledger is read back through the route", async () => {
    const a = await newMember();
    const b = await newMember();
    const recordId = randomUUID();
    await pool.query(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', 'ada@example.com', 'message', 'msg-1', 'reach me at ada@example.com', 'test-model', 'extract-contact', 0.9)`,
      [a.ws, recordId],
    );
    const app = createApp({ dbReady: async () => true, workspaces: { pool, session } });
    const path = `/evidence/value?recordTable=contacts&recordId=${recordId}&field=email`;

    const mine = await app.request(path, { headers: { cookie: a.cookie } });
    expect(mine.status).toBe(200);
    const body = (await mine.json()) as { value: { quote: string; confidence: unknown; value: string; model: string } };
    expect(body.value.quote).toBe("reach me at ada@example.com");
    expect(body.value.value).toBe("ada@example.com");
    expect(body.value.model).toBe("test-model");
    expect(body.value.confidence).toBe(0.9);

    const theirs = await app.request(path, { headers: { cookie: b.cookie } });
    expect(theirs.status).toBe(200);
    expect(await theirs.json()).toEqual({ value: null });
  });
});
