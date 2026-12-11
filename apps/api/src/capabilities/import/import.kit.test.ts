import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";

export const url = process.env.DATABASE_URL;
export const enabled = Boolean(url) || Boolean(process.env.CI);

const session = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

export type Role = "member" | "viewer" | "admin";
export type Member = { user: string; cookie: string };

export type Counts = { rows: number; create: number; update: number; error: number };
export type Preview = {
  id: string;
  object: string;
  status: string;
  expires_at: string;
  counts: Counts;
  preview: {
    create: { row: number; fields: Record<string, string> }[];
    update: { row: number; record_id: string; fields: Record<string, string> }[];
    error: { row: number; code: string }[];
  };
};

export const sqlState = (e: unknown): string | undefined => (e as { code?: string }).code;

// the record tables a dry run must never touch
const RECORD_TABLES = ["contacts", "companies", "deals", "field_values"] as const;

export function useImportDb() {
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

  const addUser = async (ws: string, role: Role): Promise<Member> => {
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, session));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await pool.query("insert into workspaces (id, name) values ($1, 'Import')", [ws]);
    return { ws, member: await addUser(ws, "member"), viewer: await addUser(ws, "viewer"), admin: await addUser(ws, "admin") };
  };

  // owner-side seed as the system so the audit trigger accepts it
  const seed = async <T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_kind', 'system', true)");
      const r = await c.query<T>(sql, params);
      await c.query("commit");
      return r.rows;
    } catch (err) {
      await c.query("rollback").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  };

  const contact = async (ws: string, first: string, email: string | null): Promise<string> =>
    String((await seed("insert into contacts (workspace_id, first_name, email) values ($1, $2, $3) returning id", [ws, first, email]))[0]?.id);
  const company = async (ws: string, name: string, domain: string | null): Promise<string> =>
    String((await seed("insert into companies (workspace_id, name, domain) values ($1, $2, $3) returning id", [ws, name, domain]))[0]?.id);
  const deal = async (ws: string, name: string, companyId: string | null): Promise<string> =>
    String((await seed("insert into deals (workspace_id, name, company_id) values ($1, $2, $3) returning id", [ws, name, companyId]))[0]?.id);

  // a stored batch with rows, whose expiry is `expiresInMinutes` from now (negative: already past)
  const batch = async (ws: string, user: string, expiresInMinutes: number, rowCount = 2): Promise<string> => {
    const id = String(
      (
        await seed(
          `insert into import_batches (workspace_id, object, status, mapping, row_count, create_count, update_count, error_count, created_by, created_at, expires_at)
           values ($1, 'contacts', 'previewed', '{"object":"contacts","columns":{"0":"first_name"},"unknownColumns":[]}', $3, $3, 0, 0, $2,
                   now() - interval '25 hours', now() + make_interval(mins => $4::int)) returning id`,
          [ws, user, rowCount, expiresInMinutes],
        )
      )[0]?.id,
    );
    await seed(
      `insert into import_rows (workspace_id, batch_id, row_number, action, data)
       select $1, $2, n, 'create', jsonb_build_object('first_name', 'Seeded' || n) from generate_series(1, $3::int) as n`,
      [ws, id, rowCount],
    );
    return id;
  };

  const count = async (sql: string, params: unknown[] = []): Promise<number> =>
    Number((await pool.query<{ c: string }>(`select count(*)::int as c from (${sql}) q`, params)).rows[0]?.c);

  const batchCount = (ws: string) => count("select 1 from import_batches where workspace_id = $1", [ws]);
  const rowCount = (ws: string) => count("select 1 from import_rows where workspace_id = $1", [ws]);

  // a digest of every record table of the workspace: any insert, update or delete changes it
  const recordDigest = async (ws: string): Promise<string[]> => {
    const out: string[] = [];
    for (const table of RECORD_TABLES) {
      const r = await pool.query<{ d: string }>(
        `select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) || ':' || count(*)::text as d from ${table} t where workspace_id = $1`,
        [ws],
      );
      out.push(`${table}=${r.rows[0]?.d}`);
    }
    return out;
  };

  const request = (cookie: string | null, method: string, path: string, body?: string, p: pg.Pool = pool) =>
    createApp({ dbReady: async () => true, workspaces: { pool: p, session } }).request(path, {
      method,
      headers: { ...(cookie ? { cookie } : {}), "content-type": "application/json" },
      ...(body === undefined ? {} : { body }),
    });

  const post = (cookie: string | null, body: unknown, p: pg.Pool = pool) =>
    request(cookie, "POST", "/import/dry-run", typeof body === "string" ? body : JSON.stringify(body), p);
  const get = (cookie: string | null, id: string, p: pg.Pool = pool) => request(cookie, "GET", `/import/batches/${id}`, undefined, p);

  // the global purge sweep touches every workspace: hold the shared lock from the call to the release
  const withSweepLock = async <T>(run: () => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query("select pg_advisory_lock(hashtext('mycrm-global-sweep'))");
      return await run();
    } finally {
      await c.query("select pg_advisory_unlock(hashtext('mycrm-global-sweep'))").catch(() => undefined);
      c.release();
    }
  };

  // a pool whose connections fail every statement that matches `pattern`, with cell text in the error
  const failingPool = (pattern: RegExp): pg.Pool =>
    new Proxy(pool, {
      get(target, prop) {
        if (prop === "connect") {
          return async () => {
            const client = await target.connect();
            const original = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
            const ownQuery = Object.getOwnPropertyDescriptor(client, "query");
            const release = client.release.bind(client) as (err?: Error | boolean) => void;
            // the client returns to the shared pool: put the real query back first
            Object.assign(client, {
              release: (err?: Error | boolean) => {
                if (ownQuery) Object.defineProperty(client, "query", ownQuery);
                else Reflect.deleteProperty(client, "query");
                release(err);
              },
              query: (...args: unknown[]) => {
                const first = args[0];
                const text = typeof first === "string" ? first : ((first as { text?: string } | undefined)?.text ?? "");
                if (pattern.test(text)) return Promise.reject(Object.assign(new Error("failed on ana@acme.com"), { code: "XX000" }));
                return original(...args);
              },
            });
            return client;
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

  return {
    pool: () => pool,
    newWorkspace,
    addUser,
    seed,
    contact,
    company,
    deal,
    batch,
    count,
    batchCount,
    rowCount,
    recordDigest,
    request,
    post,
    get,
    withSweepLock,
    failingPool,
  };
}

export type ImportDb = ReturnType<typeof useImportDb>;
