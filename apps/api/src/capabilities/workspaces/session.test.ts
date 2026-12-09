import { createHmac, randomBytes } from "node:crypto";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../app";
import { loadSessionConfig } from "./index";

const secret = "s".repeat(32);
const config = { secret, ttlHours: 168, secureCookie: false };

function cookieFor(token: string): string {
  const sig = createHmac("sha256", secret).update(`cookie:${token}`).digest("base64url");
  return `mycrm_session=${token}.${sig}`;
}

function appWith(connect: () => Promise<unknown>) {
  const spy = vi.fn(connect);
  const pool = { connect: spy } as unknown as pg.Pool;
  const app = createApp({ dbReady: async () => true, workspaces: { pool, session: config } });
  return { app, connect: spy };
}

describe("session (unit)", () => {
  it("WSP-22 a cookie with a tampered signature gets 401 without a database lookup", async () => {
    const { app, connect } = appWith(async () => {
      throw new Error("must not be called");
    });
    const good = cookieFor(randomBytes(32).toString("base64url"));
    const last = good.slice(-1);
    const tampered = good.slice(0, -1) + (last === "A" ? "B" : "A");
    const res = await app.request("/me", { headers: { cookie: tampered } });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
    expect(connect).not.toHaveBeenCalled();
  });

  it("WSP-24 a request without a session cookie gets 401", async () => {
    const { app } = appWith(async () => {
      throw new Error("must not be called");
    });
    const res = await app.request("/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
  });

  it("WSP-28 a database failure during session lookup answers 503 and never admits", async () => {
    const { app, connect } = appWith(async () => {
      throw new Error("db down");
    });
    const res = await app.request("/me", { headers: { cookie: cookieFor(randomBytes(32).toString("base64url")) } });
    expect(connect).toHaveBeenCalled();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
  });

  it("WSP-29 the API refuses to start without a SESSION_SECRET of at least 32 characters", () => {
    expect(() => loadSessionConfig({})).toThrow();
    expect(() => loadSessionConfig({ SESSION_SECRET: "x".repeat(31) })).toThrow();
    const cfg = loadSessionConfig({ SESSION_SECRET: "x".repeat(32) });
    expect(cfg.ttlHours).toBe(168);
    expect(cfg.secret).toBe("x".repeat(32));
  });
});
