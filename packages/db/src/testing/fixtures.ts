import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll } from "vitest";
import { createPool } from "../index";

export const databaseUrl = process.env.DATABASE_URL;
// CI without a database still runs the suites so that they fail in beforeAll; locally they are skipped.
export const databaseEnabled = Boolean(databaseUrl) || Boolean(process.env.CI);

export type Role = "admin" | "member" | "viewer";
export type Values = Record<string, unknown>;

export type TestDatabase = {
  /** The file's shared pool, created on first use and closed in afterAll. */
  pool: pg.Pool;
  newWorkspace: (opts?: { id?: string; name?: string }) => Promise<string>;
  newUser: (opts?: { id?: string; email?: string }) => Promise<string>;
  /** Creates a user and makes it a member of the workspace; returns the user id. */
  addMember: (ws: string, role?: Role) => Promise<string>;
  seedContact: (ws: string, values?: Values) => Promise<string>;
  seedCompany: (ws: string, values?: Values) => Promise<string>;
  seedDeal: (ws: string, values?: Values) => Promise<string>;
  /** The first column of the first row as a number, for `select count(*) ...` queries. */
  count: (sql: string, params?: unknown[]) => Promise<number>;
  /** Registers a workspace or user created elsewhere for cleanup in afterAll. */
  trackWorkspace: (id: string) => void;
  trackUser: (id: string) => void;
};

let shared: pg.Pool | undefined;
let active = 0;

function sharedPool(): pg.Pool {
  if (!databaseUrl) throw new Error("DATABASE_URL is required in CI");
  shared ??= createPool(databaseUrl);
  return shared;
}

// Forwards to the lazily created pool, so a suite can capture `pool` before beforeAll runs.
const lazyPool = new Proxy({} as pg.Pool, {
  get(_target, prop) {
    const real = sharedPool();
    const value: unknown = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function insertRow(table: string, values: Values): Promise<string> {
  const columns = Object.keys(values);
  const sql = `insert into ${table} (${columns.map(quoteIdent).join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")}) returning id`;
  const r = await sharedPool().query<{ id: string }>(sql, Object.values(values));
  return String(r.rows[0]?.id);
}

/**
 * Database fixtures for one describe block. Call it inside `describe.skipIf(!databaseEnabled)` so the hooks are skipped
 * with the suite. Workspaces are deleted (their rows cascade) before users, then the pool is closed.
 */
export function useDatabase(defaults: { workspaceName?: string } = {}): TestDatabase {
  const workspaces: string[] = [];
  const users: string[] = [];

  let started = false;

  beforeAll(() => {
    sharedPool();
    started = true;
    active += 1;
  });

  // the last running block closes the pool; a later block in the same file creates a new one
  afterAll(async () => {
    if (!started || !shared) return;
    const pool = shared;
    try {
      if (workspaces.length) await pool.query("delete from workspaces where id = any($1)", [workspaces]);
      if (users.length) await pool.query("delete from users where id = any($1)", [users]);
    } finally {
      active -= 1;
      if (active === 0) {
        shared = undefined;
        await pool.end();
      }
    }
  });

  const newUser: TestDatabase["newUser"] = async (opts = {}) => {
    const id = opts.id ?? randomUUID();
    users.push(id);
    await sharedPool().query("insert into users (id, email) values ($1, $2)", [id, opts.email ?? `${id}@t.test`]);
    return id;
  };

  return {
    pool: lazyPool,
    newWorkspace: async (opts = {}) => {
      const id = opts.id ?? randomUUID();
      workspaces.push(id);
      await sharedPool().query("insert into workspaces (id, name) values ($1, $2)", [id, opts.name ?? defaults.workspaceName ?? "Test workspace"]);
      return id;
    },
    newUser,
    addMember: async (ws, role = "member") => {
      const user = await newUser();
      await sharedPool().query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
      return user;
    },
    seedContact: (ws, values = {}) => insertRow("contacts", { workspace_id: ws, first_name: "Ada", ...values }),
    seedCompany: (ws, values = {}) => insertRow("companies", { workspace_id: ws, name: "Acme", ...values }),
    seedDeal: (ws, values = {}) => insertRow("deals", { workspace_id: ws, name: "Big deal", ...values }),
    count: async (sql, params = []) => {
      const r = await sharedPool().query(sql, params);
      const row: Record<string, unknown> | undefined = r.rows[0];
      return Number(row ? Object.values(row)[0] : undefined);
    },
    trackWorkspace: (id) => void workspaces.push(id),
    trackUser: (id) => void users.push(id),
  };
}
