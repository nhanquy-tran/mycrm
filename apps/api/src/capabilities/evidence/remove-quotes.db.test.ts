import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withAppRole, withWorkspace } from "../workspaces";
import { listFieldEvidence, pgEvidenceStore, removeQuotesForSources } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });
const SYSTEM = { kind: "system" as const, id: null };

describe.skipIf(!enabled)("quote removal in evidence (database)", () => {
  let pool: pg.Pool;
  const workspaces: string[] = [];
  const users: string[] = [];

  const newMember = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Evidence quotes')", [ws]);
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, user]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { ws, cookie: made.cookie.split(";")[0] ?? "" };
  };

  // owner-side write as the system so the audit trigger accepts it
  const asOwner = async (sql: string, params: unknown[]) => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      await c.query(sql, params);
      await c.query("commit");
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const fieldValue = (ws: string, recordId: string, value: string, sourceType: string, sourceId: string, quote: string) =>
    asOwner(
      `insert into field_values (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', $3, $4, $5, $6, 'test-model', 'extract-contact', 0.9)`,
      [ws, recordId, value, sourceType, sourceId, quote],
    );
  const reviewItem = (ws: string, recordId: string, value: string, sourceId: string, quote: string) =>
    asOwner(
      `insert into review_items (workspace_id, record_table, record_id, field, value, source_type, source_id, quote, model, task, confidence)
       values ($1, 'contacts', $2, 'email', $3, 'message', $4, $5, 'test-model', 'extract-contact', 0.3)`,
      [ws, recordId, value, sourceId, quote],
    );

  // every evidence row of the given workspaces, with the quote, its removal time and the value
  const snapshot = async (...ws: string[]) =>
    (
      await pool.query(
        `select 'field_values' as t, value, quote, quote_removed_at from field_values where workspace_id = any($1)
         union all
         select 'review_items', value, quote, quote_removed_at from review_items where workspace_id = any($1)
         order by 1, 2`,
        [ws],
      )
    ).rows;
  const byValue = (rows: Record<string, unknown>[], value: string) => rows.find((r) => r.value === value);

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

  it("CAP-70 removal nulls the quote, keeps the value and is idempotent", async () => {
    const a = await newMember();
    const b = await newMember();
    const r1 = randomUUID();
    const m1Source = "a@x.test:msg1";
    const m1Uuid = randomUUID();
    await fieldValue(a.ws, r1, "from-uuid", "message", m1Uuid, "quote by uuid");
    await reviewItem(a.ws, r1, "review-source", m1Source, "quote of review item");
    await fieldValue(a.ws, randomUUID(), "from-note", "note", m1Source, "quote of note");
    await fieldValue(b.ws, randomUUID(), "in-b", "message", m1Source, "quote in B");
    const keys = [m1Source, m1Uuid];

    await withWorkspace(pool, a.ws, (c) => removeQuotesForSources(c, keys), SYSTEM);
    const first = await snapshot(a.ws, b.ws);
    await withWorkspace(pool, a.ws, (c) => removeQuotesForSources(c, keys), SYSTEM);
    await withAppRole(pool, (c) => removeQuotesForSources(c, keys), SYSTEM);
    const later = await snapshot(a.ws, b.ws);

    for (const v of ["from-uuid", "review-source"]) {
      expect(byValue(first, v)?.quote, v).toBeNull();
      expect(byValue(first, v)?.quote_removed_at, v).not.toBeNull();
    }
    expect(byValue(first, "from-note")).toMatchObject({ quote: "quote of note", quote_removed_at: null });
    expect(byValue(first, "in-b")).toMatchObject({ quote: "quote in B", quote_removed_at: null });
    expect(later).toEqual(first); // the second run and the run without a workspace change 0 rows

    const ev = await withWorkspace(pool, a.ws, (c) => listFieldEvidence(c, "contacts", r1, ["email"]));
    expect(ev.email).toMatchObject({ value: "from-uuid", quote: null, quoteRemoved: true });

    const history = await createApp({ dbReady: async () => true, workspaces: { pool, session } }).request(
      `/records/contacts/${r1}/fields/email/history`,
      { headers: { cookie: a.cookie } },
    );
    expect(history.status).toBe(200);
    const items = ((await history.json()) as { items: Record<string, unknown>[] }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "ai", value: "from-uuid", quote: null });

    const review = await pgEvidenceStore(pool).listReviewItems(a.ws, {});
    expect(review.items.map((i) => [i.value, i.quote])).toEqual([["review-source", null]]);
  });

  it("CAP-71 direct quote edits and a null quote without a time are refused", async () => {
    const a = await newMember();
    const r1 = randomUUID();
    await fieldValue(a.ws, r1, "kept-value", "message", "a@x.test:msg1", "original quote");
    const before = await snapshot(a.ws);

    const asApp = async (sql: string) => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("set local role mycrm_app");
        await c.query("select set_config('app.workspace_id', $1, true)", [a.ws]);
        await c.query("select set_config('app.actor_kind', 'system', true)");
        await c.query(sql, [a.ws]);
        return null;
      } catch (e) {
        return (e as { code?: string }).code ?? null;
      } finally {
        await c.query("rollback").catch(() => undefined);
        c.release();
      }
    };
    const asTableOwner = (sql: string) =>
      asOwner(sql, [a.ws]).then(
        () => null,
        (e: unknown) => (e as { code?: string }).code ?? null,
      );

    expect(await asApp("update field_values set quote = 'new text' where workspace_id = $1")).toBe("42501");
    expect(await asApp("update field_values set quote = null, quote_removed_at = now() where workspace_id = $1")).toBe("42501");
    expect(await asTableOwner("update field_values set quote = null where workspace_id = $1")).toBe("23514");
    expect(await asTableOwner("update field_values set quote = null, quote_removed_at = now(), value = 'changed' where workspace_id = $1")).toBe(
      "23514",
    );
    expect(await snapshot(a.ws)).toEqual(before);
  });
});
