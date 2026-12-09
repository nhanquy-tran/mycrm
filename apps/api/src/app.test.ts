import { describe, expect, it } from "vitest";
import { createApp } from "./app";

describe("health endpoints", () => {
  it("healthz answers ok without touching the database", async () => {
    const res = await createApp({ dbReady: async () => false }).request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
  it("readyz fails closed with 503 when the database is down", async () => {
    const res = await createApp({ dbReady: async () => false }).request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", checks: { db: "fail" } });
  });
  it("readyz is ok when the database answers", async () => {
    const res = await createApp({ dbReady: async () => true }).request("/readyz");
    expect(res.status).toBe(200);
  });
});
