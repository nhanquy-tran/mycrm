import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { Hono } from "hono";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { createApp, type AppEnv } from "../../app";
import { PUBLIC_ROUTES } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };
const workspaceId = randomUUID();

const cookie = () => {
  const token = randomBytes(32).toString("base64url");
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
};

// a pool whose session_lookup answers with the given role (any string, to test bad data)
function poolWithRole(role: string): pg.Pool {
  const client = {
    query: async (sql: string) => {
      if (sql.includes("session_lookup")) {
        return { rows: [{ session_id: randomUUID(), user_id: randomUUID(), workspace_id: workspaceId, role }] };
      }
      return { rows: [], command: sql.trim().toLowerCase() === "commit" ? "COMMIT" : "SELECT" };
    },
    release: () => undefined,
  };
  return { connect: async () => client } as unknown as pg.Pool;
}

const build = (role: string, routes: (app: Hono<AppEnv>) => void) =>
  createApp({ dbReady: async () => true, workspaces: { pool: poolWithRole(role), session: config }, routes });

const call = (app: Hono<AppEnv>, method: string, path: string, withCookie = true) =>
  app.request(path, { method, headers: withCookie ? { cookie: cookie() } : {} });

describe("role checks (unit)", () => {
  it("WSP-50 viewer write is refused before the handler runs", async () => {
    const handler = vi.fn((c) => c.json({ ok: true }));
    const app = build("viewer", (a) => {
      a.post("/widgets", handler);
      a.delete("/widgets/1", handler);
    });
    for (const [method, path] of [["POST", "/widgets"], ["DELETE", "/widgets/1"]] as const) {
      const res = await call(app, method, path);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden" });
    }
    expect(handler).not.toHaveBeenCalled();
    // a member passes the same default
    const memberApp = build("member", (a) => a.post("/widgets", handler));
    expect((await call(memberApp, "POST", "/widgets")).status).toBe(200);
  });

  it("WSP-50 viewer can read", async () => {
    const app = build("viewer", (a) => {
      a.get("/widgets", (c) => c.json({ role: c.get("session").role, workspaceId: c.get("session").workspaceId }));
    });
    const res = await call(app, "GET", "/widgets");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ role: "viewer", workspaceId });
  });

  it("WSP-51 admin route admits admins only", async () => {
    const { requireRole } = await import("./index");
    const results: Record<string, number> = {};
    for (const role of ["admin", "member", "viewer"]) {
      const app = build(role, (a) => {
        a.post("/admin-things", requireRole("admin"), (c) => c.json({ ok: true }));
      });
      results[role] = (await call(app, "POST", "/admin-things")).status;
    }
    expect(results).toEqual({ admin: 200, member: 403, viewer: 403 });
  });

  it("WSP-51 declaring a role below the default fails at app creation", async () => {
    const { requireRole } = await import("./index");
    expect(() =>
      build("admin", (a) => {
        a.delete("/widgets/:id", requireRole("viewer"), (c) => c.json({ ok: true }));
      }),
    ).toThrow(/DELETE \/widgets\/:id/);
  });

  it("WSP-53 unknown role is refused", async () => {
    const handler = vi.fn((c) => c.json({ ok: true }));
    const app = build("owner", (a) => a.get("/widgets", handler));
    const res = await call(app, "GET", "/widgets");
    expect(res.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("WSP-53 a new route without a session gets 401", async () => {
    const handler = vi.fn((c) => c.json({ ok: true }));
    const app = build("admin", (a) => a.get("/widgets", handler));
    const res = await call(app, "GET", "/widgets", false);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("WSP-53 createApp refuses routes without the session and role middleware", () => {
    const handler = vi.fn((c) => c.json({ ok: true }));
    expect(() => createApp({ dbReady: async () => true, routes: (a) => a.get("/widgets", handler) })).toThrow(
      /routes need workspaces/,
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it("WSP-54 the allowlist holds exactly the reviewed routes", () => {
    expect([...PUBLIC_ROUTES].sort()).toEqual(
      [
        "GET /healthz",
        "GET /readyz",
        "GET /auth/google/start",
        "GET /auth/google/callback",
        "POST /auth/sign-out",
        "POST /mcp",
        "GET /mcp",
      ].sort(),
    );
  });
});
