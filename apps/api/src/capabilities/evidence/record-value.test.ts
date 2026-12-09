import { randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIDENCE_THRESHOLD, pgEvidenceStore, type EvidenceInput } from "./index";

const WS = randomUUID();
const REC = randomUUID();

const input = (over: Record<string, unknown> = {}): EvidenceInput =>
  ({
    recordTable: "contacts",
    recordId: REC,
    field: "email",
    value: "ada@example.com",
    sourceType: "message",
    sourceId: "M1",
    quote: "reach me at ada@example.com",
    model: "test-model",
    task: "extract",
    confidence: 0.8,
    ...over,
  }) as EvidenceInput;

type Call = { sql: string; params: unknown[] };

// a fake pool: transaction plumbing succeeds, `onQuery` decides the result for data statements
function fakePool(onQuery: (sql: string, params: unknown[]) => unknown) {
  const calls: Call[] = [];
  const release = vi.fn();
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (/^\s*(begin|commit|rollback|set local|select set_config)/i.test(sql)) return { rows: [], command: "OK" };
    return onQuery(sql, params);
  });
  const connect = vi.fn(async () => ({ query, release }));
  return { pool: { connect } as unknown as pg.Pool, calls, connect };
}

const row = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  record_table: "contacts",
  record_id: REC,
  field: "email",
  value: "ada@example.com",
  source_type: "message",
  source_id: "M1",
  quote: "q",
  model: "m",
  task: "extract",
  confidence: "0.8",
  created_at: new Date(),
  ...over,
});

const into = (calls: Call[], table: string) => calls.filter((c) => new RegExp(`insert into ${table}\\b`, "i").test(c.sql));

describe("recordValue", () => {
  it("EVD-42 a value at the threshold is written to the ledger only", async () => {
    expect(DEFAULT_CONFIDENCE_THRESHOLD).toBe(0.75);
    const f = fakePool((sql) => (/insert into field_values/i.test(sql) ? { rows: [row()] } : { rows: [] }));
    const store = pgEvidenceStore(f.pool);
    // 0.75 >= 0.75 is written; 0.9 >= 0.75 is written
    expect(await store.recordValue(WS, input({ confidence: 0.75 }))).toEqual({ outcome: "written", duplicate: false });
    expect((await store.recordValue(WS, input({ confidence: 0.9, sourceId: "M2" }))).outcome).toBe("written");
    expect(into(f.calls, "field_values")).toHaveLength(2);
    expect(into(f.calls, "review_items")).toHaveLength(0);
  });

  it("EVD-42 a value below the threshold is queued and never written", async () => {
    const f = fakePool((sql) => (/insert into review_items/i.test(sql) ? { rows: [row()], rowCount: 1 } : { rows: [], rowCount: 0 }));
    const store = pgEvidenceStore(f.pool);
    // 0.7499 < 0.75 is queued; 0.85 < threshold 0.9 is queued
    expect((await store.recordValue(WS, input({ confidence: 0.7499 }))).outcome).toBe("queued");
    expect((await store.recordValue(WS, input({ confidence: 0.85 }), { threshold: 0.9 })).outcome).toBe("queued");
    expect(into(f.calls, "review_items")).toHaveLength(2);
    expect(into(f.calls, "field_values")).toHaveLength(0);
    const params = into(f.calls, "review_items")[0]?.params ?? [];
    for (const v of ["contacts", REC, "email", "ada@example.com", "message", "M1", "reach me at ada@example.com", "test-model", "extract", 0.7499]) {
      expect(params).toContain(v);
    }
  });

  it("EVD-43 invalid input is rejected with the pool untouched", async () => {
    const f = fakePool(() => ({ rows: [] }));
    const store = pgEvidenceStore(f.pool);
    const cases: Array<[Record<string, unknown>, { threshold?: number }?]> = [
      [{ quote: "  " }],
      [{ sourceId: undefined }],
      [{ confidence: Number.NaN }],
      [{ confidence: 1.2 }],
      [{}, { threshold: 2 }],
      [{}, { threshold: 0.5 }],
      [{ recordId: "nope" }],
      [{ recordTable: "tasks" }],
    ];
    for (const [over, options] of cases) {
      await expect(store.recordValue(WS, input(over), options), JSON.stringify(over)).rejects.toThrow();
    }
    await expect(store.recordValue("nope", input())).rejects.toThrow();
    expect(f.connect).not.toHaveBeenCalled();
  });

  it("EVD-44 a repeated low-confidence value queues one row", async () => {
    let first = true;
    // on conflict do nothing: the first insert returns the row, the repeat returns none
    const f = fakePool((sql) => {
      if (!/insert into review_items/i.test(sql)) return { rows: [], rowCount: 0 };
      const hit = first;
      first = false;
      return hit ? { rows: [row()], rowCount: 1 } : { rows: [], rowCount: 0 };
    });
    const store = pgEvidenceStore(f.pool);
    expect(await store.recordValue(WS, input({ confidence: 0.4 }))).toEqual({ outcome: "queued", duplicate: false });
    expect(await store.recordValue(WS, input({ confidence: 0.4, value: "other@example.com" }))).toEqual({
      outcome: "queued",
      duplicate: true,
    });
    expect(into(f.calls, "review_items").every((c) => /on conflict/i.test(c.sql))).toBe(true);
  });

  it("EVD-45 a failed queue insert or connection rejects and writes nothing", async () => {
    const boom = new Error("queue insert failed");
    const f = fakePool((sql) => {
      if (/insert into review_items/i.test(sql)) throw boom;
      return { rows: [row()] };
    });
    await expect(pgEvidenceStore(f.pool).recordValue(WS, input({ confidence: 0.5 }))).rejects.toBe(boom);
    expect(into(f.calls, "field_values")).toHaveLength(0);
    expect(f.calls.some((c) => /^\s*rollback/i.test(c.sql))).toBe(true);
    expect(f.calls.some((c) => /^\s*commit/i.test(c.sql))).toBe(false);

    const down = new Error("connection refused");
    const connect = vi.fn().mockRejectedValue(down);
    await expect(pgEvidenceStore({ connect } as unknown as pg.Pool).recordValue(WS, input({ confidence: 0.9 }))).rejects.toBe(down);
  });

  it("EVD-48 a malformed cursor or limit rejects before any query", async () => {
    const f = fakePool(() => ({ rows: [] }));
    const store = pgEvidenceStore(f.pool);
    await expect(store.listReviewItems(WS, { cursor: "not-a-cursor" })).rejects.toThrow();
    await expect(store.listReviewItems(WS, { limit: 0 })).rejects.toThrow();
    await expect(store.listReviewItems(WS, { limit: 101 })).rejects.toThrow();
    expect(f.connect).not.toHaveBeenCalled();
  });
});
