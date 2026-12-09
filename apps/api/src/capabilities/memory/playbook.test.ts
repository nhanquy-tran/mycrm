import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig } from "../workspaces";

const secret = "t".repeat(40);
const session = loadSessionConfig({ SESSION_SECRET: secret, PUBLIC_URL: "http://localhost:8090" });

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

// session lookups answer with the cookie's role; every query that touches playbook_versions or takes its lock is recorded
function fakePool(opts: { fail?: boolean } = {}) {
  const roles = new Map<string, string>();
  const playbookQueries: string[] = [];
  const inserts: string[] = [];
  let current = "";
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes("session_lookup")) {
        const role = roles.get(String(params?.[0] ?? "")) ?? current;
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: randomUUID(), role }] };
      }
      const lower = sql.trim().toLowerCase();
      if (lower.includes("playbook_versions") || lower.includes("advisory")) {
        playbookQueries.push(sql);
        if (opts.fail) throw new Error("db down: secret object");
        if (/^\s*insert/i.test(sql)) inserts.push(sql);
        // no version stored yet; the row carries every name a store might read
        return {
          rows: [{ section: "audience", version: 0, max: 0, max_version: 0, current_version: 0, body: "", source: "person", created_at: new Date(), updated_at: new Date() }],
          command: lower.startsWith("insert") ? "INSERT" : "SELECT",
        };
      }
      return { rows: [], command: lower === "commit" ? "COMMIT" : "SELECT" };
    },
    release: () => undefined,
  };
  const pool = { connect: async () => client } as unknown as pg.Pool;
  const as = (role: string) => {
    current = role;
    return cookie();
  };
  return { pool, playbookQueries, inserts, as };
}

const appOn = (pool: pg.Pool, withMemory = true) =>
  createApp({ dbReady: async () => true, workspaces: { pool, session }, ...(withMemory ? { memory: { pool } } : {}) });

const put = (app: ReturnType<typeof appOn>, section: string, raw: string, c: string) =>
  app.request(`/playbook/${section}`, { method: "PUT", headers: { cookie: c, "content-type": "application/json" }, body: raw });

describe("playbook routes (unit)", () => {
  it("MEM-42 bad section and bad bodies", async () => {
    const { pool, playbookQueries, as } = fakePool();
    const app = appOn(pool);
    const c = as("admin");

    const unknown = await put(app, "pricing", JSON.stringify({ body: "x", expectedVersion: 0 }), c);
    expect(unknown.status).toBe(404);

    const bad = [
      "{not json",
      JSON.stringify({ body: null, expectedVersion: 0 }),
      JSON.stringify({ body: "  ", expectedVersion: 0 }),
      JSON.stringify({ body: "x".repeat(2001), expectedVersion: 0 }),
      JSON.stringify({ body: "x", expectedVersion: "1" }),
    ];
    for (const raw of bad) {
      const res = await put(app, "audience", raw, c);
      expect([raw.slice(0, 20), res.status]).toEqual([raw.slice(0, 20), 400]);
      expect(await res.json()).toEqual({ error: "invalid_playbook" });
    }
    expect(playbookQueries).toHaveLength(0);
  });

  it("MEM-43 admin, member, viewer and anonymous callers", async () => {
    const { pool, inserts, as } = fakePool();
    const app = appOn(pool);
    const body = JSON.stringify({ body: "Dentists", expectedVersion: 0 });
    const get = (c?: string) => app.request("/playbook", c ? { headers: { cookie: c } } : {});

    const admin = as("admin");
    expect((await get(admin)).status).toBe(200);
    const member = as("member");
    expect((await get(member)).status).toBe(200);
    const viewer = as("viewer");
    expect((await get(viewer)).status).toBe(200);
    expect((await get()).status).toBe(401);

    const before = inserts.length;
    expect((await put(app, "audience", body, as("member"))).status).toBe(403);
    expect((await put(app, "audience", body, as("viewer"))).status).toBe(403);
    expect((await app.request("/playbook/audience", { method: "PUT", headers: { "content-type": "application/json" }, body })).status).toBe(401);
    expect(inserts.length).toBe(before);

    expect((await put(app, "audience", body, as("admin"))).status).toBe(200);
    expect(inserts.length).toBe(before + 1);
  });

  it("MEM-47 routes answer through createApp and a database error is 503", async () => {
    const ok = fakePool();
    expect((await appOn(ok.pool).request("/playbook", { headers: { cookie: ok.as("admin") } })).status).toBe(200);

    const down = fakePool({ fail: true });
    const app = appOn(down.pool);
    const c = down.as("admin");
    const getRes = await app.request("/playbook", { headers: { cookie: c } });
    expect(getRes.status).toBe(503);
    expect(await getRes.json()).toEqual({ error: "unavailable" });
    const putRes = await put(app, "audience", JSON.stringify({ body: "Dentists", expectedVersion: 0 }), c);
    expect(putRes.status).toBe(503);
    expect(await putRes.json()).toEqual({ error: "unavailable" });
    expect(down.inserts).toHaveLength(0);

    const none = fakePool();
    const bare = appOn(none.pool, false);
    expect((await bare.request("/playbook", { headers: { cookie: none.as("admin") } })).status).toBe(404);
  });
});
