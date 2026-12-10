import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { decryptSecret } from "@mycrm/shared/secrets";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig, signValue } from "../workspaces";

const SECRET = "t".repeat(40);
const sessionConfig = loadSessionConfig({ SESSION_SECRET: SECRET, PUBLIC_URL: "http://localhost:8090" });
const key = randomBytes(32);
const INFO_URL = "https://api.hubapi.com/oauth/v2/private-apps/get/access-token-info";
const READ_CONTACTS = "crm.objects.contacts.read";
const READ_DEALS = "crm.objects.deals.read";
const TOKEN = "pat-na1-abc";

type Role = "admin" | "member" | "viewer";
type Person = { workspaceId: string; userId: string; role: Role; token: string; cookie: string };
const people: Person[] = [];
function person(role: Role, workspaceId: string = randomUUID()): Person {
  const token = randomBytes(24).toString("base64url");
  const p = { workspaceId, userId: randomUUID(), role, token, cookie: `mycrm_session=${signValue(token, SECRET)}` };
  people.push(p);
  return p;
}

const sessionHash = (token: string) => createHmac("sha256", SECRET).update(`session:${token}`).digest("hex");

type Db = { statements: { sql: string; params: unknown[] }[]; failStore: boolean; pool: pg.Pool };
const writes = (db: Db) => db.statements.filter((s) => /insert\s+into\s+hubspot_connections/i.test(s.sql));
const ciphertextOf = (s: { params: unknown[] }) => String(s.params.find((p) => typeof p === "string" && p.startsWith("v1.")));

// answers the session lookup the middleware runs; records every statement on hubspot_connections
function fakeDb(): Db {
  const db: Db = { statements: [], failStore: false, pool: undefined as unknown as pg.Pool };
  db.pool = {
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes("session_lookup")) {
          const p = people.find((x) => sessionHash(x.token) === params[0]);
          return { rows: p ? [{ session_id: randomUUID(), user_id: p.userId, workspace_id: p.workspaceId, role: p.role }] : [] };
        }
        if (/hubspot_connections/i.test(sql)) {
          if (db.failStore) throw new Error("database down");
          db.statements.push({ sql, params });
          if (/^\s*select/i.test(sql)) {
            return {
              rows: [{ hub_id: "123", scopes: [READ_CONTACTS, READ_DEALS], status: "active", connected_at: new Date("2026-12-01T00:00:00Z") }],
            };
          }
          return { rows: [{ hub_id: "123", scopes: [READ_CONTACTS], status: "active", connected_at: new Date() }], rowCount: 1 };
        }
        return { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : undefined };
      },
      release: () => undefined,
    }),
  } as unknown as pg.Pool;
  return db;
}

type Call = { url: string; method: string; body: string; signal: boolean };
type Stub = { calls: Call[]; fetch: typeof fetch };
type Answer = () => Response | Promise<Response>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const info = (scopes: string[], hubId = 123) => () => json({ hubId, scopes });

function stub(answer: Answer = info([READ_CONTACTS, READ_DEALS])): Stub & { set: (a: Answer) => void } {
  const calls: Call[] = [];
  let current = answer;
  const f = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: String(init?.body ?? ""), signal: Boolean(init?.signal) });
    return current();
  };
  return { calls, fetch: f as typeof fetch, set: (a) => (current = a) };
}

function build(s: Stub, db: Db = fakeDb()) {
  const app = createApp({
    dbReady: async () => true,
    workspaces: { pool: db.pool, session: sessionConfig },
    connections: {
      pool: db.pool,
      session: sessionConfig,
      encryptionKey: key,
      google: { config: null, fetch: s.fetch },
      hubspot: { fetch: s.fetch, clearSyncPause: async () => undefined },
    },
  });
  return { app, db };
}

const put = (app: ReturnType<typeof build>["app"], p: Person | null, body: unknown) =>
  app.request("/connections/hubspot", {
    method: "PUT",
    headers: { "content-type": "application/json", ...(p ? { cookie: p.cookie } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const get = (app: ReturnType<typeof build>["app"], p: Person | null) =>
  app.request("/connections/hubspot", { headers: p ? { cookie: p.cookie } : {} });
const del = (app: ReturnType<typeof build>["app"], p: Person | null, q = "?confirm=true") =>
  app.request(`/connections/hubspot${q}`, { method: "DELETE", headers: p ? { cookie: p.cookie } : {} });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("hubspot connection routes", () => {
  it("IMP-57 a read-only token connects", async () => {
    const s = stub();
    const { app, db } = build(s);
    const admin = person("admin");
    const res = await put(app, admin, { token: TOKEN });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { connected: boolean; hubId: string; scopes: string[] };
    expect(body.connected).toBe(true);
    expect(String(body.hubId)).toBe("123");
    expect(body.scopes).toEqual([READ_CONTACTS, READ_DEALS]);
    expect(s.calls).toHaveLength(1);
    expect(JSON.parse(s.calls[0]?.body ?? "{}")).toEqual({ tokenKey: TOKEN });
    expect(writes(db)).toHaveLength(1);
  });

  it("IMP-59 a write scope stores nothing", async () => {
    const s = stub(info([READ_CONTACTS, "crm.objects.contacts.write"]));
    const { app, db } = build(s);
    const admin = person("admin");
    const first = await put(app, admin, { token: TOKEN });
    expect(first.status).toBe(400);
    expect(((await first.json()) as { error: string }).error).toBe("hubspot_write_scope");

    s.set(info([READ_CONTACTS, "crm.import"]));
    const importScope = await put(app, admin, { token: TOKEN });
    expect(((await importScope.json()) as { error: string }).error).toBe("hubspot_write_scope");

    s.set(info(["oauth"]));
    const second = await put(app, admin, { token: TOKEN });
    expect(second.status).toBe(400);
    expect(((await second.json()) as { error: string }).error).toBe("hubspot_invalid_token");
    expect(writes(db)).toHaveLength(0);
  });

  it("IMP-60 invalid input and a rejected token", async () => {
    const s = stub();
    const { app, db } = build(s);
    const admin = person("admin");
    for (const bad of ["{}", { token: 5 }, { token: "a b" }, { token: "" }, { token: "x".repeat(513) }, "not json"]) {
      const res = await put(app, admin, bad);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_body");
    }
    expect(s.calls).toHaveLength(0);

    for (const status of [401, 403]) {
      s.set(() => json({ message: "bad" }, status));
      const res = await put(app, admin, { token: "pat-na1-rejected" });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("hubspot_invalid_token");
    }
    expect(writes(db)).toHaveLength(0);
  });

  it("IMP-61 failures answer 503 and keep the old token", async () => {
    const s = stub();
    const { app, db } = build(s);
    const admin = person("admin");
    expect((await put(app, admin, { token: TOKEN })).status).toBe(200);
    expect(writes(db)).toHaveLength(1);
    const first = db.statements.filter((x) => /insert/i.test(x.sql))[0];
    if (!first) throw new Error("no insert");

    const failures: Answer[] = [
      () => json({ message: "boom" }, 500),
      () => Promise.reject(Object.assign(new Error("timed out"), { name: "TimeoutError" })),
      () => new Response("<html>not json", { status: 200 }),
    ];
    for (const fail of failures) {
      s.set(fail);
      const res = await put(app, admin, { token: `pat-na1-new-${randomUUID()}` });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: string }).error).toBe("hubspot_unavailable");
    }

    s.set(info([READ_CONTACTS]));
    db.failStore = true;
    const res = await put(app, admin, { token: "pat-na1-new-store" });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("unavailable");
    db.failStore = false;

    expect(writes(db)).toHaveLength(1);
    expect(decryptSecret(key, ciphertextOf(first), `hubspot-token:${admin.workspaceId}`)).toBe(TOKEN);
  });

  it("IMP-62 roles gate the routes", async () => {
    const s = stub();
    const { app, db } = build(s);
    const ws = randomUUID();
    const admin = person("admin", ws);
    const member = person("member", ws);
    const viewer = person("viewer", ws);

    for (const p of [member, viewer]) {
      expect((await put(app, p, { token: TOKEN })).status).toBe(403);
      expect((await del(app, p)).status).toBe(403);
    }
    expect((await put(app, null, { token: TOKEN })).status).toBe(401);
    expect((await del(app, null)).status).toBe(401);
    expect(s.calls).toHaveLength(0);
    expect(writes(db)).toHaveLength(0);
    expect(db.statements.some((x) => /delete\s+from\s+hubspot_connections/i.test(x.sql))).toBe(false);

    const res = await get(app, member);
    expect(res.status).toBe(200);
    const raw = await res.text();
    const body = JSON.parse(raw) as Record<string, unknown>;
    expect(String(body.hubId)).toBe("123");
    expect(body.scopes).toEqual([READ_CONTACTS, READ_DEALS]);
    expect(body.status).toBe("active");
    expect(body).not.toHaveProperty("token");
    expect(body).not.toHaveProperty("tokenCiphertext");
    expect(raw).not.toContain("v1.");
    expect((await get(app, null)).status).toBe(401);
    expect((await get(app, admin)).status).toBe(200);
  });

  it("IMP-66 the stub sees exactly one token-info request", async () => {
    const s = stub();
    const { app } = build(s);
    const admin = person("admin");
    expect((await put(app, admin, { token: TOKEN })).status).toBe(200);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]?.url).toBe(INFO_URL);
    expect(s.calls[0]?.method).toBe("POST");
    expect(JSON.parse(s.calls[0]?.body ?? "{}")).toEqual({ tokenKey: TOKEN });
    expect(s.calls[0]?.signal).toBe(true);

    expect((await get(app, admin)).status).toBe(200);
    expect(s.calls).toHaveLength(1);
  });
});
