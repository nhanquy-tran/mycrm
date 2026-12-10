import { describe, expect, it, vi } from "vitest";
import { createHubspotApi } from "./hubspotApi";

const SECRET = "SECRET-SERVER-TEXT";
const TOKEN = "pat-na1-secret-token";

const connected = { connected: true, hubId: "123", scopes: ["crm.objects.contacts.read"], status: "active", connectedAt: "2026-12-01T10:00:00.000Z" };
const sync = [
  { objectType: "contacts", linked: 2, skipped: 0, lastSyncedAt: null, lastError: null, updatedAt: null },
  { objectType: "companies", linked: 0, skipped: 0, lastSyncedAt: null, lastError: null, updatedAt: null },
  { objectType: "deals", linked: 0, skipped: 0, lastSyncedAt: null, lastError: null, updatedAt: null },
];
const gone = { disconnected: true, revokedAtProvider: false };

const reply = (status: number, body: unknown) => vi.fn(async () => ({ status, ok: status < 300, json: async () => body }) as Response);
const asFetch = (f: unknown) => f as typeof fetch;

type Call = { name: string; run: (f: typeof fetch) => Promise<unknown>; okBody: unknown; method: string; path: string };
const calls: Call[] = [
  { name: "status", run: (f) => createHubspotApi(f).status(), okBody: connected, method: "GET", path: "/api/connections/hubspot" },
  { name: "syncStatus", run: (f) => createHubspotApi(f).syncStatus(), okBody: sync, method: "GET", path: "/api/import/hubspot-sync" },
  { name: "connect", run: (f) => createHubspotApi(f).connect(TOKEN), okBody: connected, method: "PUT", path: "/api/connections/hubspot" },
  { name: "disconnect", run: (f) => createHubspotApi(f).disconnect(), okBody: gone, method: "DELETE", path: "/api/connections/hubspot?confirm=true" },
];

describe("hubspot client", () => {
  it("IMP-81 ok, error statuses, network failure and malformed body", async () => {
    for (const c of calls) {
      const okFetch = reply(200, c.okBody);
      expect(await c.run(asFetch(okFetch)), c.name).toEqual({ kind: "ok", value: c.okBody });
      const [path, init] = okFetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(path).toBe(c.path);
      expect(init.method).toBe(c.method);
      expect(init.credentials).toBeTruthy();

      const statuses: [number, string][] = [
        [400, "hubspot_write_scope"],
        [401, "unauthenticated"],
        [403, "forbidden"],
        [503, "unavailable"],
      ];
      for (const [status, code] of statuses) {
        const r = (await c.run(asFetch(reply(status, { error: code, detail: SECRET })))) as { kind: string; code: string; message: string };
        expect(r.kind, `${c.name} ${status}`).toBe("error");
        expect(r.code).toBe(code);
        expect(r.message.length).toBeGreaterThan(0);
        expect(r.message).not.toContain(SECRET);
        expect(r.message).not.toContain(TOKEN);
        if (code === "hubspot_write_scope") expect(r.message).toMatch(/read-only/i);
        if (code === "unauthenticated") expect(r.message).toMatch(/sign in/i);
      }

      const down = (await c.run(asFetch(vi.fn(async () => Promise.reject(new Error(`boom ${SECRET} ${TOKEN}`)))))) as { kind: string; code: string; message: string };
      expect(down.kind).toBe("error");
      expect(down.code).toBe("network");
      expect(down.message).not.toContain(SECRET);
      expect(down.message).not.toContain(TOKEN);

      const bad = (await c.run(asFetch(reply(200, {})))) as { kind: string; code: string; message: string };
      expect(bad.kind, c.name).toBe("error");
      expect(bad.code).toBe("malformed");
    }

    // the token travels only in the PUT body
    const f = reply(200, connected);
    await createHubspotApi(asFetch(f)).connect(TOKEN);
    const [path, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).not.toContain(TOKEN);
    expect(JSON.parse(String(init.body))).toEqual({ token: TOKEN });
  });
});
