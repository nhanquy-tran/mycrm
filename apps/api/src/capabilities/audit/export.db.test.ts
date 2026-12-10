import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withAppRole, withWorkspace } from "../workspaces";
import { pgAuditStore, type AuditStore } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

const HEADER = "time,actor_kind,actor_id,action,record_type,record_id";

describe.skipIf(!enabled)("audit export (database)", () => {
  let pool: pg.Pool;
  const wsA = randomUUID();
  const wsB = randomUUID();
  const wsC = randomUUID();
  const adminA = randomUUID();
  const adminB = randomUUID();
  const adminC = randomUUID();
  const cookies: Record<string, string> = {};
  const lines = (body: string) => body.split("\r\n").filter((l) => l !== "");

  const app = (store?: AuditStore, p: pg.Pool = pool) =>
    createApp({ dbReady: async () => true, workspaces: { pool: p, session }, ...(store ? { audit: { store } } : {}) });
  const get = (a: ReturnType<typeof app>, who: string, query: string) => a.request(`/audit/export?${query}`, { headers: { cookie: cookies[who] ?? "" } });

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    for (const [ws, admin, name] of [
      [wsA, adminA, "Ada Lovelace"],
      [wsB, adminB, "Bob Other"],
      [wsC, adminC, "Cyd Third"],
    ] as const) {
      await pool.query("insert into workspaces (id, name, plan) values ($1, 'Audit export', 'team')", [ws]);
      await pool.query("insert into users (id, email, display_name) values ($1, $2, $3)", [admin, `${name.split(" ")[0]?.toLowerCase()}-${admin}@leak.test`, name]);
      await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'admin')", [ws, admin]);
      const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: admin, workspaceId: ws }, session));
      cookies[ws] = made.cookie.split(";")[0] ?? "";
    }
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query("delete from workspaces where id = any($1)", [[wsA, wsB, wsC]]);
    await pool.query("delete from users where id = any($1)", [[adminA, adminB, adminC]]);
    await pool.end();
  });

  const insertEvent = (ws: string, at: string, rowId: string, actor: string, columns: string[] = ["secret_column_name"]) =>
    pool.query(
      `insert into audit_events (workspace_id, occurred_at, actor_kind, actor_id, operation, table_name, row_id, changed_columns)
       values ($1, $2::timestamptz, 'person', $3, 'update', 'invitations', $4, $5)`,
      [ws, at, actor, rowId, columns],
    );

  it("PLN-27 a Team admin downloads only their workspace's events in range", async () => {
    // range 2020-03-02 <= time < 2020-03-09: 7 days; the start is included and the end excluded
    const inside = ["2020-03-02T00:00:00Z", "2020-03-04T12:30:15Z", "2020-03-08T23:59:59Z"];
    for (const [i, at] of inside.entries()) await insertEvent(wsA, at, `a-in-${i}`, adminA);
    await insertEvent(wsA, "2020-03-01T23:59:59Z", "a-before", adminA);
    await insertEvent(wsA, "2020-03-09T00:00:00Z", "a-end", adminA);
    await insertEvent(wsB, "2020-03-04T12:30:15Z", "b-in", adminB);

    const res = await get(app(), wsA, "from=2020-03-02&to=2020-03-09");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="audit-2020-03-02-2020-03-09.csv"');
    const body = await res.text();
    const rows = lines(body);
    expect(rows[0]).toBe(HEADER);
    expect(rows.slice(1)).toEqual([
      `2020-03-02T00:00:00.000000Z,person,${adminA},update,invitations,a-in-0`,
      `2020-03-04T12:30:15.000000Z,person,${adminA},update,invitations,a-in-1`,
      `2020-03-08T23:59:59.000000Z,person,${adminA},update,invitations,a-in-2`,
    ]);
    for (const leak of ["b-in", "Ada Lovelace", "Bob Other", "leak.test", "secret_column_name"]) expect(body).not.toContain(leak);

    const none = await withAppRole(pool, async (c) => (await c.query("select 1 from audit_events")).rowCount);
    expect(none).toBe(0);
  });

  it("PLN-30 2500 events arrive once each in three reads", async () => {
    // minute 1000..1039 share one timestamp (40 rows) across the first batch boundary
    await pool.query(
      `insert into audit_events (workspace_id, occurred_at, actor_kind, actor_id, operation, table_name, row_id, changed_columns)
       select $1, '2020-04-01T00:00:00Z'::timestamptz + ((case when g between 1000 and 1039 then 1000 else g end) || ' minutes')::interval,
              'person', $2, 'update', 'invitations', 'p30-' || g, '{}'
       from generate_series(1, 2500) g`,
      [wsC, adminC],
    );
    const expected = (
      await pool.query<{ row_id: string }>(
        `select row_id from audit_events where workspace_id = $1 and table_name = 'invitations'
         and occurred_at >= '2020-04-01' and occurred_at < '2020-04-05' order by occurred_at, id`,
        [wsC],
      )
    ).rows.map((r) => r.row_id);
    expect(expected).toHaveLength(2500);

    const real = pgAuditStore(pool);
    const reads: { limit: number; rows: number }[] = [];
    const spy: AuditStore = {
      list: real.list,
      exportBatch: async (ws, query) => {
        const rows = await real.exportBatch(ws, query);
        reads.push({ limit: query.limit, rows: rows.length });
        // lands behind the cursor: it must neither repeat nor reorder what was read
        if (reads.length === 1) await insertEvent(wsC, "2020-04-01T00:01:00Z", "p30-late", adminC, []);
        return rows;
      },
    };
    const res = await get(app(spy), wsC, "from=2020-04-01&to=2020-04-05");
    expect(res.status).toBe(200);
    const rows = lines(await res.text());
    expect(rows[0]).toBe(HEADER);
    const ids = rows.slice(1).map((l) => l.split(",")[5]);
    expect(ids).toEqual(expected);
    expect(new Set(ids).size).toBe(2500);
    expect(reads).toHaveLength(3);
    for (const r of reads) expect(r.limit).toBeLessThanOrEqual(1000);
    expect(reads.map((r) => r.rows)).toEqual([1000, 1000, 500]);
  }, 60_000);

  it("PLN-31 failures fail closed and a working export is recorded", async () => {
    const exports = async (ws: string) =>
      (
        await pool.query<{ actor_kind: string; actor_id: string; operation: string; table_name: string; changed_columns: string[] }>(
          "select actor_kind, actor_id, operation, table_name, changed_columns from audit_events where workspace_id = $1 and table_name = 'audit_export'",
          [ws],
        )
      ).rows;

    const before = (await exports(wsB)).length;
    const ok = await get(app(), wsB, "from=2020-05-01&to=2020-05-08");
    expect(ok.status).toBe(200);
    await ok.text();
    const after = await exports(wsB);
    expect(after).toHaveLength(before + 1);
    expect(after[after.length - 1]).toMatchObject({ actor_kind: "person", actor_id: adminB, operation: "insert", table_name: "audit_export", changed_columns: [] });

    // an audit insert that fails: 503, no CSV, no event
    const failingInsert = new Proxy(pool, {
      get(target, prop) {
        if (prop === "connect") {
          return async () => {
            const client = await target.connect();
            return new Proxy(client, {
              get(t, p) {
                if (p === "query") {
                  return (...args: unknown[]) => {
                    const first = args[0];
                    if (typeof first === "string" && /insert into audit_events/i.test(first)) return Promise.reject(new Error("insert-boom"));
                    return (t.query as (...x: unknown[]) => unknown).apply(t, args);
                  };
                }
                const value: unknown = Reflect.get(t, p);
                return typeof value === "function" ? (value as (...x: unknown[]) => unknown).bind(t) : value;
              },
            });
          };
        }
        const value: unknown = Reflect.get(target, prop);
        return typeof value === "function" ? (value as (...x: unknown[]) => unknown).bind(target) : value;
      },
    });
    const refused = await get(app(undefined, failingInsert as unknown as pg.Pool), wsB, "from=2020-05-01&to=2020-05-08");
    expect(refused.status).toBe(503);
    const text = await refused.text();
    expect(text).toBe('{"error":"unavailable"}');
    expect(text).not.toContain(HEADER);
    expect(await exports(wsB)).toHaveLength(before + 1);
  });
});
