import { describe, expect, it, vi } from "vitest";
import type { MeResponse } from "@mycrm/shared";
import { createApiClient } from "./api";

const me: MeResponse = {
  user: { id: "u1", email: "ana@acme.test", displayName: "Ana" },
  workspace: { id: "w1", name: "Acme" },
  role: "admin",
};

describe("api client", () => {
  it("WSP-39 the API client maps /api/me and sign-out responses", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(me), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const api = createApiClient(fetchFn);

    expect(await api.me()).toEqual({ kind: "ok", me });
    expect(await api.me()).toEqual({ kind: "unauthenticated" });
    expect(await api.me()).toEqual({ kind: "error" });
    expect(await api.me()).toEqual({ kind: "error" });
    expect(await api.signOut()).toBe(true);
    expect(await api.signOut()).toBe(false);

    const calls = fetchFn.mock.calls;
    expect(calls).toHaveLength(6);
    for (const [, init] of calls) expect(init?.credentials).toBe("same-origin");
    for (const [url] of calls.slice(0, 4)) expect(String(url)).toBe("/api/me");
    for (const [url, init] of calls.slice(4)) {
      expect(String(url)).toBe("/api/auth/sign-out");
      expect(init?.method).toBe("POST");
    }
  });
});
