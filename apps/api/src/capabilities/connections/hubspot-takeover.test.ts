import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { decryptSecret } from "@mycrm/shared/secrets";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig, signValue } from "../workspaces";

const SECRET = "t".repeat(40);
const sessionConfig = loadSessionConfig({ SESSION_SECRET: SECRET, PUBLIC_URL: "http://localhost:8090" });
const key = randomBytes(32);
const NEW_TOKEN = "pat-na1-new";

type Admin = { workspaceId: string; userId: string; token: string; cookie: string };
const admins: Admin[] = [];
function admin(workspaceId: string = randomUUID()): Admin {
  const token = randomBytes(24).toString("base64url");
  const a = { workspaceId, userId: randomUUID(), token, cookie: `mycrm_session=${signValue(token, SECRET)}` };
  admins.push(a);
  return a;
}
const sessionHash = (token: string) => createHmac("sha256", SECRET).update(`session:${token}`).digest("hex");

type Statement = { client: pg.PoolClient; sql: string; params: unknown[] };
type Event = { kind: "sql"; statement: Statement } | { kind: "clear"; client: pg.PoolClient; workspaceId: string };

// a pool that answers the session lookup and records, in order, every statement and every injected clear
function fakeDb() {
  const events: Event[] = [];
  const pool = {
    connect: async () => {
      const client = {
        query: async (sql: string, params: unknown[] = []) => {
          if (sql.includes("session_lookup")) {
            const a = admins.find((x) => sessionHash(x.token) === params[0]);
            return { rows: a ? [{ session_id: randomUUID(), user_id: a.userId, workspace_id: a.workspaceId, role: "admin" }] : [] };
          }
          events.push({ kind: "sql", statement: { client: client as unknown as pg.PoolClient, sql, params } });
          if (/insert\s+into\s+hubspot_connections/i.test(sql)) {
            return { rows: [{ hub_id: "123", scopes: ["crm.objects.contacts.read"], status: "active", connected_at: new Date() }], rowCount: 1 };
          }
          return { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : undefined };
        },
        release: () => undefined,
      };
      return client;
    },
  } as unknown as pg.Pool;
  return { events, pool };
}

const sqlOf = (events: Event[]) => events.flatMap((e) => (e.kind === "sql" ? [e.statement] : []));
const upserts = (events: Event[]) => sqlOf(events).filter((s) => /insert\s+into\s+hubspot_connections/i.test(s.sql));
const finished = (events: Event[], word: "commit" | "rollback") => sqlOf(events).some((s) => s.sql.trim().toLowerCase() === word);

const hubspotFetch = (async () =>
  new Response(JSON.stringify({ hubId: 123, scopes: ["crm.objects.contacts.read"] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  })) as typeof fetch;

type Clear = (client: pg.PoolClient, workspaceId: string) => Promise<void>;

function build(clear: Clear | null = null) {
  const db = fakeDb();
  const clearSyncPause: Clear = async (client, workspaceId) => {
    db.events.push({ kind: "clear", client, workspaceId });
    if (clear) await clear(client, workspaceId);
  };
  const app = createApp({
    dbReady: async () => true,
    workspaces: { pool: db.pool, session: sessionConfig },
    connections: {
      pool: db.pool,
      session: sessionConfig,
      encryptionKey: key,
      google: { config: null, fetch: hubspotFetch },
      hubspot: { fetch: hubspotFetch, clearSyncPause },
    },
  });
  return { app, db };
}

const put = (app: ReturnType<typeof build>["app"], who: Admin, body: unknown) =>
  app.request("/connections/hubspot", {
    method: "PUT",
    headers: { "content-type": "application/json", cookie: who.cookie },
    body: JSON.stringify(body),
  });

describe("hubspot reconnect takeover", () => {
  it("IMP-89 reconnect takes over", async () => {
    const a = admin();
    // three starting points: made by A, connected_by null (admin deleted), no connection yet; the database state differs, the request is the same
    for (const start of ["made by A", "admin deleted", "no connection"]) {
      const b = admin();
      const { app, db } = build();
      const res = await put(app, b, { token: NEW_TOKEN, connectedBy: a.userId });
      expect([start, res.status]).toEqual([start, 200]);

      const written = upserts(db.events);
      expect(written).toHaveLength(1);
      const [statement] = written;
      // the session user is the one written, never the id the body names
      expect(statement?.params).toContain(b.userId);
      expect(statement?.params).not.toContain(a.userId);
      // both columns are set on conflict too, so a reconnect moves them
      const update = /do\s+update\s+set([\s\S]*)$/i.exec(statement?.sql ?? "")?.[1] ?? "";
      expect(update).toMatch(/connected_by/i);
      expect(update).toMatch(/connected_at\s*=\s*(now\(\)|excluded\.connected_at)/i);
      const ciphertext = String(statement?.params.find((p) => typeof p === "string" && p.startsWith("v1.")));
      expect(decryptSecret(key, ciphertext, `hubspot-token:${b.workspaceId}`)).toBe(NEW_TOKEN);
      expect(db.events.filter((e) => e.kind === "clear")).toHaveLength(1);
      expect(finished(db.events, "commit")).toBe(true);
    }
  });

  it("IMP-92 the clear is injected and shares the transaction", async () => {
    const b = admin();
    const { app, db } = build();
    const res = await put(app, b, { token: NEW_TOKEN });
    expect(res.status).toBe(200);

    const clears = db.events.flatMap((e) => (e.kind === "clear" ? [e] : []));
    expect(clears).toHaveLength(1);
    expect(clears[0]?.workspaceId).toBe(b.workspaceId);
    const upsert = upserts(db.events)[0];
    expect(clears[0]?.client).toBe(upsert?.client);

    // the clear runs inside the transaction: after the upsert, before the commit
    const order = db.events.map((e) => (e.kind === "clear" ? "clear" : /insert\s+into\s+hubspot_connections/i.test(e.statement.sql) ? "upsert" : e.statement.sql.trim().toLowerCase()));
    expect(order.indexOf("upsert")).toBeLessThan(order.indexOf("clear"));
    expect(order.indexOf("clear")).toBeLessThan(order.lastIndexOf("commit"));
    // connections never names the sync tables itself
    expect(sqlOf(db.events).some((s) => /hubspot_sync_state/i.test(s.sql))).toBe(false);
  });

  it("IMP-93 clear failure keeps the old connection", async () => {
    const lockTimeout = Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });
    for (const failure of [new Error("database down"), lockTimeout]) {
      const b = admin();
      const { app, db } = build(async () => {
        throw failure;
      });
      const res = await put(app, b, { token: "pat-na1-two" });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: string }).error).toBe("unavailable");
      // the upsert ran in a transaction that was rolled back, never committed
      expect(finished(db.events, "rollback")).toBe(true);
      // the session lookup commits its own transaction earlier; only a commit after the upsert would be the reconnect's
      const statements = sqlOf(db.events).map((s) => s.sql.trim().toLowerCase());
      const upsertAt = statements.findIndex((s) => /insert\s+into\s+hubspot_connections/.test(s));
      expect(upsertAt).toBeGreaterThanOrEqual(0);
      expect(statements.slice(upsertAt).includes("commit")).toBe(false);
    }

    // a wait for a locked sync-state row ends after 5 s, set for this transaction only, before the clear
    const b = admin();
    const { app, db } = build();
    expect((await put(app, b, { token: "pat-na1-two" })).status).toBe(200);
    const order = db.events.map((e) => (e.kind === "clear" ? "clear" : e.statement.sql.replace(/\s+/g, " ").trim().toLowerCase()));
    const timeoutAt = order.findIndex((s) => /^set local lock_timeout\s*=\s*'5s'$/.test(s));
    expect(timeoutAt).toBeGreaterThanOrEqual(0);
    expect(timeoutAt).toBeLessThan(order.indexOf("clear"));
    expect(order.some((s) => /^set lock_timeout|^set session/.test(s))).toBe(false);
  });
});
