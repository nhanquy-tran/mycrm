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

  it("WSP-91 the audit client call builds the query and never throws", async () => {
    const event = {
      id: "e1",
      occurredAt: "2026-12-08T10:00:00.000Z",
      actorKind: "system",
      actorId: null,
      actorName: null,
      operation: "insert",
      table: "invitations",
      rowId: "r1",
      changedColumns: ["email"],
    };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ events: [event], nextCursor: "c2" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error("offline"));
    const api = createApiClient(fetchFn);
    const query = { actorKind: "system", table: "invitations", before: "c1" } as const;

    expect(await api.auditEvents(query)).toEqual({ kind: "ok", events: [event], nextCursor: "c2" });
    expect(await api.auditEvents(query)).toEqual({ kind: "forbidden" });
    expect(await api.auditEvents(query)).toEqual({ kind: "error" });
    expect(await api.auditEvents(query)).toEqual({ kind: "error" });

    expect(fetchFn.mock.calls).toHaveLength(4);
    for (const [url, init] of fetchFn.mock.calls) {
      expect(String(url)).toBe("/api/audit?actorKind=system&table=invitations&before=c1&limit=50");
      expect(init?.credentials).toBe("same-origin");
    }
  });
});
