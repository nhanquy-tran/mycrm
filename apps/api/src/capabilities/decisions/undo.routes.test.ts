import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWorkspace } from "../workspaces";
import { makeEnv } from "./proposals-kit.test";
import { registerUndoHandlers, seed } from "./undo-kit.test";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("undo routes (database)", () => {
  let pool: pg.Pool;
  const env = makeEnv(() => pool);
  const { newWorkspace, send } = env;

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
        c.query<{ status: string; undone_by: string | null; undone_at: Date | null }>(
          "select status, undone_by, undone_at from proposals where id = $1",
          [id],
        ),
      )
    ).rows[0];

  it("DEC-54 pending, rejected, undone, no inverse, no undo and unknown ids", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const pending = await seed(pool, a.ws, { status: "pending", inverse: null });
    const rejected = await seed(pool, a.ws, { status: "pending", inverse: null });
    await pool.query("update proposals set status = 'rejected', decided_by = $2, decided_at = now() where id = $1", [rejected.id, a.member.user]);
    const undone = await seed(pool, a.ws);
    await pool.query("update proposals set status = 'undone', undone_by = $2, undone_at = now() where id = $1", [undone.id, a.member.user]);
    const noInverse = await seed(pool, a.ws, { inverse: null });
    const noUndo = await seed(pool, a.ws, { actionClass: "record_create" });
    const other = await seed(pool, b.ws);

    const answer = async (id: string) => {
      const res = await send("POST", `/proposals/${id}/undo`, a.member.cookie);
      return { status: res.status, body: (await res.json()) as { error?: string } };
    };
    for (const p of [pending, rejected, undone, noInverse]) {
      const r = await answer(p.id);
      expect(r.status).toBe(409);
      expect(r.body.error).toBe("not_undoable");
    }
    const r5 = await answer(noUndo.id);
    expect(r5.status).toBe(409);
    expect(r5.body.error).toBe("no_undo");
    expect((await answer(other.id)).status).toBe(404);
    expect((await answer("not-a-uuid")).status).toBe(404);

    expect((await state(a.ws, pending.id))?.status).toBe("pending");
    expect((await state(a.ws, rejected.id))?.status).toBe("rejected");
    expect((await state(a.ws, undone.id))?.status).toBe("undone");
    expect((await state(a.ws, noInverse.id))?.status).toBe("done");
    const left = await state(a.ws, noUndo.id);
    expect(left?.status).toBe("done");
    expect(left?.undone_by).toBeNull();
    expect((await state(b.ws, other.id))?.status).toBe("done");
  });

  it("DEC-57 no session, viewer and body fields", async () => {
    const { ws, admin, member, viewer } = await newWorkspace();
    const p = await seed(pool, ws);
    expect((await send("POST", `/proposals/${p.id}/undo`, null)).status).toBe(401);
    expect((await send("POST", `/proposals/${p.id}/undo`, viewer.cookie)).status).toBe(403);
    expect((await state(ws, p.id))?.status).toBe("done");

    const res = await send("POST", `/proposals/${p.id}/undo`, member.cookie, { undone_by: admin.user, undoneBy: admin.user });
    expect(res.status).toBe(200);
    const after = await state(ws, p.id);
    expect(after?.status).toBe("undone");
    expect(after?.undone_by).toBe(member.user);
    expect(after?.undone_at).toBeInstanceOf(Date);
    // the undo function restored the field the action wrote
    const name = (await pool.query<{ name: string }>("select name from companies where id = $1", [p.company])).rows[0]?.name;
    expect(name).toBe(p.before);
  });

  it("DEC-59 a failing database gives 503", async () => {
    const { ws, member } = await newWorkspace();
    const p = await seed(pool, ws);
    const secret = `secret-${randomUUID()}`;
    const failing = {
      connect: async () => {
        const client = await pool.connect();
        return new Proxy(client, {
          get(target, key) {
            if (key === "query") {
              return (q: unknown, ...rest: unknown[]) =>
                typeof q === "string" && /proposals/.test(q)
                  ? Promise.reject(new Error(`db down ${secret}`))
                  : (target.query as (...a: unknown[]) => unknown)(q, ...rest);
            }
            const value = Reflect.get(target, key) as unknown;
            return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
          },
        });
      },
      query: (...a: unknown[]) => (pool.query as (...x: unknown[]) => unknown)(...a),
      on: () => undefined,
    } as unknown as pg.Pool;

    const res = await send("POST", `/proposals/${p.id}/undo`, member.cookie, undefined, failing);
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ error: "unavailable" });
    expect(text).not.toContain(secret);
    expect(text).not.toContain(p.after);
    expect((await state(ws, p.id))?.status).toBe("done");
  });
});
