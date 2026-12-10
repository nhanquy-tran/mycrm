import { describe, expect, it, vi } from "vitest";
import { createImportApi } from "./importApi";

const preview = {
  id: "b1",
  object: "contacts",
  status: "previewed",
  expires_at: "2026-12-11T10:00:00.000Z",
  counts: { rows: 2, create: 1, update: 0, error: 1 },
  preview: { create: [{ row: 1, fields: { name: "Ana" } }], update: [], error: [{ row: 2, code: "missing_required" }] },
};
const applied = { id: "b1", status: "committed", counts: { applied: 1, skipped: 1, failed: 0 } };
const undone = {
  id: "b1",
  status: "undone",
  counts: { deleted: 1, restored: 0, kept: 0, missing: 0 },
  undone: [{ rowNumber: 1, recordId: "r1", outcome: "deleted" }],
  kept: [],
};

const SECRET = "SECRET-CELL-TEXT";
const reply = (status: number, body: unknown) => vi.fn(async () => ({ status, ok: status < 300, json: async () => body }) as Response);
const asFetch = (f: unknown) => f as typeof fetch;

type Call = { name: string; run: (f: typeof fetch) => Promise<unknown>; okStatus: number; okBody: unknown; path: string };
const calls: Call[] = [
  {
    name: "dryRun",
    run: (f) => createImportApi(f).dryRun({ object: "contacts", csv: "Name\nAna\n", template: "hubspot" }),
    okStatus: 201,
    okBody: preview,
    path: "/api/import/dry-run",
  },
  { name: "apply", run: (f) => createImportApi(f).apply("b1"), okStatus: 200, okBody: applied, path: "/api/import/batches/b1/apply" },
  { name: "undo", run: (f) => createImportApi(f).undo("b1"), okStatus: 200, okBody: undone, path: "/api/import/batches/b1/undo" },
];

describe("import client", () => {
  it("IMP-47 ok, each error status, a network failure and a malformed body", async () => {
    for (const c of calls) {
      const okFetch = reply(c.okStatus, c.okBody);
      expect(await c.run(asFetch(okFetch)), c.name).toEqual({ kind: "ok", value: c.okBody });
      const [path, init] = okFetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(path).toBe(c.path);
      expect(init.method).toBe("POST");
      expect(init.credentials).toBeTruthy();

      const statuses: [number, string][] = [
        [400, "invalid_mapping"],
        [413, "too_large"],
        [403, "forbidden"],
        [404, "expired"],
        [409, "undo_expired"],
        [503, "unavailable"],
      ];
      for (const [status, code] of statuses) {
        const r = (await c.run(asFetch(reply(status, { error: code, detail: SECRET })))) as { kind: string; code: string; message: string };
        expect(r.kind, `${c.name} ${status}`).toBe("error");
        expect(r.code).toBe(code);
        expect(r.message.length).toBeGreaterThan(0);
        expect(r.message).not.toContain(SECRET);
      }

      const rejected = vi.fn(async () => {
        throw new Error(SECRET);
      });
      const net = (await c.run(asFetch(rejected))) as { kind: string; code: string; message: string };
      expect(net.kind).toBe("error");
      expect(net.code).toBe("network");
      expect(net.message).not.toContain(SECRET);

      const bad = (await c.run(asFetch(reply(c.okStatus, {})))) as { kind: string; code: string; message: string };
      expect(bad.kind).toBe("error");
      expect(bad.code).toBe("malformed");
    }

    const sent = reply(201, preview);
    await createImportApi(asFetch(sent)).dryRun({ object: "deals", csv: "a,b\n1,2\n", overrides: { "0": "title" } });
    const [, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ object: "deals", csv: "a,b\n1,2\n", overrides: { "0": "title" } });
  });
});
