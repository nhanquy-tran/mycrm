import type { PlanUsageView } from "@mycrm/shared";
import { describe, expect, it, vi } from "vitest";
import { createPlanApi } from "./planApi";

const valid: PlanUsageView = {
  plan: "pro",
  entitlements: { maxDoAndTellClasses: null, allowDoSilently: true, weeklyMemoryReview: true, auditExport: false },
  usage: {
    actionClasses: { used: 2, limit: null, reached: false },
    aiSpend: { month: "2026-12", spentUsd: 4.5, capUsd: 20, percent: 22, state: "normal" },
    people: { count: 3, limit: null },
  },
};

const reply = (status: number, body: unknown) => vi.fn(async () => ({ status, ok: status < 300, json: async () => body }) as Response);

describe("plan client", () => {
  it("PLN-48 the client maps answers", async () => {
    const okFetch = reply(200, valid);
    expect(await createPlanApi(okFetch as unknown as typeof fetch).get()).toEqual({ kind: "ok", usage: valid });
    const [path, init] = okFetch.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(path).toBe("/api/plan");
    expect(init?.credentials).toBeTruthy();
    expect([undefined, "GET"]).toContain(init?.method);

    expect(await createPlanApi(reply(403, {}) as unknown as typeof fetch).get()).toEqual({ kind: "forbidden" });
    expect(await createPlanApi(reply(503, { error: "unavailable" }) as unknown as typeof fetch).get()).toEqual({ kind: "error" });
    expect(await createPlanApi(reply(200, { plan: "pro" }) as unknown as typeof fetch).get()).toEqual({ kind: "error" });
    const broken = vi.fn(async () => {
      throw new Error("network");
    });
    expect(await createPlanApi(broken as unknown as typeof fetch).get()).toEqual({ kind: "error" });
  });
});
