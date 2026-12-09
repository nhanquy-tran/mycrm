import { randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { pgEvidenceStore } from "./index";

const spyPool = (error?: Error) => {
  const connect = vi.fn(async () => {
    throw error ?? new Error("connect must not be called");
  });
  return { pool: { connect } as unknown as pg.Pool, connect };
};

describe("field locks", () => {
  it("EVD-25 invalid input is rejected before any query", async () => {
    const { pool, connect } = spyPool();
    const store = pgEvidenceStore(pool);
    const ws = randomUUID();
    const user = { kind: "person", id: randomUUID() } as const;
    const good = { recordTable: "contacts", recordId: randomUUID(), field: "phone", value: "1" };
    await expect(store.recordPersonEdit(ws, { ...good, recordId: "nope" }, user)).rejects.toThrow();
    await expect(store.recordPersonEdit(ws, { ...good, field: "  " }, user)).rejects.toThrow();
    await expect(store.recordPersonEdit(ws, { ...good, recordTable: "deals" }, user)).rejects.toThrow();
    await expect(store.recordPersonEdit(ws, good, { kind: "agent", id: randomUUID() })).rejects.toThrow();
    await expect(store.recordPersonEdit(ws, good, { kind: "system", id: null })).rejects.toThrow();
    await expect(store.recordPersonEdit("not-a-uuid", good, user)).rejects.toThrow();
    expect(connect).not.toHaveBeenCalled();
  });

  it("EVD-25 a read failure rejects instead of returning the AI value", async () => {
    const boom = new Error("pool down");
    const { pool } = spyPool(boom);
    const store = pgEvidenceStore(pool);
    const result = store.getWinningValue(randomUUID(), { recordTable: "contacts", recordId: randomUUID(), field: "email" });
    await expect(result).rejects.toBe(boom);
  });
});
