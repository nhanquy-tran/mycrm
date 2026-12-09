import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withAppRole, withWorkspace } from "../workspaces";
import { recordDone } from "./index";
import { makeEnv } from "./proposals-kit.test";
import { registerUndoHandlers, seed } from "./undo-kit.test";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

type View = { id: string; status: string; undoable?: boolean; decidedBy: string | null } & Record<string, unknown>;

describe.skipIf(!enabled)("undo (database)", () => {
  let pool: pg.Pool;
  const env = makeEnv(() => pool);
  const { newWorkspace, send, person } = env;

  beforeAll(() => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    registerUndoHandlers();
  });

  afterAll(async () => {
    if (!pool) return;
    await env.cleanup();
    await pool.end();
  });

  const state = async (ws: string, id: string) =>
    (
      await withWorkspace(pool, ws, (c) =>
        c.query<{ status: string; undone_by: string | null; inverse: Record<string, unknown> | null; decided_by: string | null }>(
          "select status, undone_by, inverse, decided_by from proposals where id = $1",
          [id],
        ),
      )
    ).rows[0];
  const name = async (company: string) =>
    (await pool.query<{ name: string }>("select name from companies where id = $1", [company])).rows[0]?.name;
  const undoMarkers = async (ws: string, marker: string) =>
    Number(
      (await pool.query<{ n: number }>("select count(*)::int as n from companies where workspace_id = $1 and name = $2", [ws, `undo-ran-${marker}`]))
        .rows[0]?.n,
    );
  const listed = async (cookie: string, status: string) =>
    ((await (await send("GET", `/proposals?status=${status}`, cookie)).json()) as { proposals: View[] }).proposals;

  it("DEC-50 approve stores the inverse and the view hides it", async () => {
    const { ws, member } = await newWorkspace();
    const p = await seed(pool, ws, { status: "pending", inverse: null });
    expect((await send("POST", `/proposals/${p.id}/approve`, member.cookie)).status).toBe(200);

    const stored = await state(ws, p.id);
    expect(stored?.status).toBe("done");
    expect(stored?.inverse).toMatchObject({ companyId: p.company, before: p.before, expect: p.after });
    const view = (await listed(member.cookie, "done")).find((v) => v.id === p.id);
    expect(view?.undoable).toBe(true);
    expect("inverse" in (view ?? {})).toBe(false);
    expect(JSON.stringify(view)).not.toContain(p.after);
  });

  it("DEC-51 a do_and_tell action appears as done and a retry makes one row", async () => {
    const { ws, member } = await newWorkspace();
    const dedupeKey = `dk-${randomUUID()}`;
    const input = {
      actionClass: "internal_write" as const,
      payload: { kind: "set" },
      summary: "Tagged Acme",
      sourceType: "message" as const,
      sourceId: `msg-${randomUUID()}`,
      evidenceQuote: "tag acme please",
      dedupeKey,
      inverse: { companyId: randomUUID(), field: "name", before: "a", expect: "b" },
    };
    const run = (over: Partial<typeof input> = {}) =>
      withWorkspace(pool, ws, (c) => recordDone(c, { ...input, ...over }), person(member.user));
    const first = await run();
    const second = await run();
    expect(second.id).toBe(first.id);
    await expect(run({ sourceId: "  ", dedupeKey: `dk-${randomUUID()}` })).rejects.toThrow();

    const rows = (await pool.query<{ id: string; status: string; decided_by: string | null }>(
      "select id, status, decided_by from proposals where workspace_id = $1",
      [ws],
    )).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "done", decided_by: null });
    expect((await listed(member.cookie, "done")).find((v) => v.id === first.id)).toMatchObject({ undoable: true, decidedBy: null });
  });

  it("DEC-52 undo runs once even when called twice at the same time", async () => {
    const { ws, member, member2 } = await newWorkspace();
    const p = await seed(pool, ws);
    const call = async (who: { user: string; cookie: string }) => {
      const res = await send("POST", `/proposals/${p.id}/undo`, who.cookie);
      return { user: who.user, status: res.status, body: (await res.json()) as { error?: string } };
    };
    const results = await Promise.all([call(member), call(member2)]);
    const winner = results.find((r) => r.status === 200);
    const loser = results.find((r) => r.status !== 200);
    expect(winner).toBeDefined();
    expect(loser?.status).toBe(409);
    expect(loser?.body.error).toBe("not_undoable");

    const after = await state(ws, p.id);
    expect(after?.status).toBe("undone");
    expect(after?.undone_by).toBe(winner?.user);
    expect(await undoMarkers(ws, p.marker)).toBe(1);
    expect(await name(p.company)).toBe(p.before);
    const events = await pool.query(
      `select 1 from audit_events where workspace_id = $1 and table_name = 'proposals' and row_id = $2 and operation = 'update'
          and actor_kind = 'person' and actor_id = $3 and 'undone_by' = any(changed_columns)`,
      [ws, p.id, winner?.user],
    );
    expect(events.rowCount).toBe(1);
  });

  it("DEC-53 a later edit blocks the undo", async () => {
    const { ws, member } = await newWorkspace();
    const p = await seed(pool, ws);
    await pool.query("update companies set name = 'Edited by Sam' where id = $1", [p.company]);
    const res = await send("POST", `/proposals/${p.id}/undo`, member.cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "changed_since" });
    expect(await name(p.company)).toBe("Edited by Sam");
    const after = await state(ws, p.id);
    expect(after?.status).toBe("done");
    expect(after?.undone_by).toBeNull();
    expect(await undoMarkers(ws, p.marker)).toBe(0);
  });

  it("DEC-55 a throwing undo and a refused person change nothing", async () => {
    const { ws, member } = await newWorkspace();
    const thrower = await seed(pool, ws, { payload: { kind: "throw" } });
    const deleter = await seed(pool, ws, { actionClass: "delete" });

    const a = await send("POST", `/proposals/${thrower.id}/undo`, member.cookie);
    expect(a.status).toBe(503);
    expect(await a.json()).toMatchObject({ error: "undo_failed" });
    const b = await send("POST", `/proposals/${deleter.id}/undo`, member.cookie);
    expect(b.status).toBe(403);
    expect(await b.json()).toMatchObject({ error: "admission_refused" });

    for (const p of [thrower, deleter]) {
      const after = await state(ws, p.id);
      expect(after?.status).toBe("done");
      expect(after?.undone_by).toBeNull();
      expect(await undoMarkers(ws, p.marker)).toBe(0);
    }
  });

  it("DEC-56 reopening, rewriting and undoing without an undoer fail", async () => {
    const { ws, member } = await newWorkspace();
    const done = await seed(pool, ws);
    const undone = await seed(pool, ws);
    await pool.query("update proposals set status = 'undone', undone_by = $2, undone_at = now() where id = $1", [undone.id, member.user]);

    const attempt = (sql: string, id: string) => withWorkspace(pool, ws, (c) => c.query(sql, [id]), person(member.user));
    await expect(attempt("update proposals set status = 'done' where id = $1", undone.id)).rejects.toMatchObject({ code: "23514" });
    await expect(attempt("update proposals set status = 'undone', undone_at = now() where id = $1", done.id)).rejects.toMatchObject({ code: "23514" });
    await expect(attempt("update proposals set status = 'pending' where id = $1", done.id)).rejects.toMatchObject({ code: "23514" });
    await expect(attempt("update proposals set payload = '{}' where id = $1", done.id)).rejects.toMatchObject({ code: "42501" });

    expect((await state(ws, done.id))?.status).toBe("done");
    expect((await state(ws, undone.id))?.status).toBe("undone");
    const payload = (await pool.query<{ payload: { marker: string } }>("select payload from proposals where id = $1", [done.id])).rows[0]?.payload;
    expect(payload?.marker).toBe(done.marker);
  });

  it("DEC-58 another workspace and no tenant cannot undo", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const p = await seed(pool, a.ws);
    const sql = "update proposals set status = 'undone', undone_by = $2, undone_at = now() where id = $1";

    const asB = await withWorkspace(pool, b.ws, (c) => c.query(sql, [p.id, b.member.user]), person(b.member.user));
    const noTenant = await withAppRole(pool, (c) => c.query(sql, [p.id, a.member.user]), person(a.member.user));
    expect(asB.rowCount).toBe(0);
    expect(noTenant.rowCount).toBe(0);
    const seen = await withAppRole(pool, (c) => c.query("select 1 from proposals where id = $1", [p.id]), person(a.member.user));
    expect(seen.rowCount).toBe(0);
    expect((await state(a.ws, p.id))?.status).toBe("done");
  });
});
