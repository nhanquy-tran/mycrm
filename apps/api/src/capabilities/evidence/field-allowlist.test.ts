import { randomUUID } from "node:crypto";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { evidenceTx, pgEvidenceStore, RECORD_FIELDS, RECORD_TABLES } from "./index";

const fakePool = () => {
  const sqls: string[] = [];
  const row = {
    id: randomUUID(),
    record_table: "contacts",
    record_id: randomUUID(),
    field: "firstName",
    value: "Ada",
    source_type: "message",
    source_id: "m-1",
    quote: "q",
    model: "m",
    task: "t",
    confidence: "0.5",
    created_at: new Date("2026-01-01T00:00:00Z"),
  };
  const query = vi.fn(async (sql: string) => {
    sqls.push(sql);
    return { rows: [row], rowCount: 1, command: "SELECT" };
  });
  const connect = vi.fn(async () => ({ query, release: () => undefined }));
  return { pool: { connect } as unknown as pg.Pool, connect, inserts: () => sqls.filter((s) => /insert into (field_values|person_edits)/.test(s)) };
};

describe("record field allow-list", () => {
  it("EVD-70 the allow-list names the view properties of each table", () => {
    for (const table of RECORD_TABLES) expect(RECORD_FIELDS[table], table).toBeDefined();
    expect([...RECORD_TABLES].sort()).toEqual(["companies", "contacts", "deals"]);
    expect([...(RECORD_FIELDS.contacts ?? [])].sort()).toEqual(["companyId", "email", "firstName", "lastName", "phone", "title"]);
    expect([...(RECORD_FIELDS.companies ?? [])].sort()).toEqual(["domain", "name"]);
    expect([...(RECORD_FIELDS.deals ?? [])].sort()).toEqual(["amount", "companyId", "contactId", "name", "stageId"]);
    for (const table of RECORD_TABLES) {
      for (const field of RECORD_FIELDS[table] ?? []) expect(field.includes("_"), field).toBe(false);
    }
  });

  it("EVD-71 a snake_case or unknown field is rejected and a listed field is accepted", async () => {
    const ws = randomUUID();
    const recordId = randomUUID();
    const user = { kind: "person", id: randomUUID() } as const;
    const ai = (field: string) => ({
      recordTable: "contacts",
      recordId,
      field,
      value: "Ada",
      sourceType: "message",
      sourceId: "m-1",
      quote: "q",
      model: "m",
      task: "t",
      confidence: 0.5,
    });
    const edit = (field: string) => ({ recordTable: "contacts", recordId, field, value: "Ada" });

    const bad = fakePool();
    const store = pgEvidenceStore(bad.pool);
    for (const field of ["first_name", "nickname"]) {
      await expect(store.insertValue(ws, ai(field)), field).rejects.toThrow(new RegExp(`contacts.*${field}|${field}.*contacts`));
      await expect(store.recordPersonEdit(ws, edit(field), user), field).rejects.toThrow(new RegExp(`contacts.*${field}|${field}.*contacts`));
    }
    expect(bad.connect).not.toHaveBeenCalled();
    expect(bad.inserts()).toEqual([]);

    const good = fakePool();
    const goodStore = pgEvidenceStore(good.pool);
    await goodStore.insertValue(ws, ai("firstName"));
    await goodStore.recordPersonEdit(ws, edit("firstName"), user);
    expect(good.inserts().filter((s) => s.includes("field_values"))).toHaveLength(1);
    expect(good.inserts().filter((s) => s.includes("person_edits"))).toHaveLength(1);

    const custom = fakePool();
    const customStore = pgEvidenceStore(custom.pool);
    const named = /contacts.*custom\.|custom\..*contacts/;
    await customStore.recordPersonEdit(ws, edit("custom.renewal_date"), user);
    expect(custom.inserts().filter((s) => s.includes("person_edits"))).toHaveLength(1);
    const connects = custom.connect.mock.calls.length;
    await expect(customStore.recordPersonEdit(ws, edit("custom.Bad Key"), user)).rejects.toThrow(named);
    await expect(customStore.insertValue(ws, ai("custom.renewal_date"))).rejects.toThrow(named);
    expect(custom.connect.mock.calls.length).toBe(connects);
    expect(custom.inserts()).toHaveLength(1);
    const winner = await customStore.getWinningValue(ws, { recordTable: "contacts", recordId, field: "custom.renewal_date" });
    expect(winner?.source).toBe("person");
  });

  it("EVD-71 a custom field is accepted by the transaction insertValue only", async () => {
    const ws = randomUUID();
    const recordId = randomUUID();
    const user = { kind: "person", id: randomUUID() } as const;
    const evidence = (field: string) => ({
      recordTable: "contacts",
      recordId,
      field,
      value: "Retail",
      sourceType: "message",
      sourceId: "m-1",
      quote: "industry is Retail",
      model: "m",
      task: "field-fill",
      confidence: 0.9,
    });
    const named = /contacts.*custom\.|custom\..*contacts/;

    const tx = fakePool();
    const client = await tx.pool.connect();
    const store = evidenceTx(client);
    await store.insertValue(ws, evidence("custom.industry"));
    expect(tx.inserts().filter((s) => s.includes("field_values"))).toHaveLength(1);
    const before = tx.inserts().length;
    await expect(store.insertValue(ws, evidence("custom.Bad Key"))).rejects.toThrow(named);
    await expect(
      store.findValue(ws, { recordTable: "contacts", recordId, field: "custom.industry", sourceId: "m-1", value: "Retail" }),
    ).rejects.toThrow(named);
    expect(tx.inserts()).toHaveLength(before);

    const pool = fakePool();
    const poolStore = pgEvidenceStore(pool.pool);
    await expect(poolStore.insertValue(ws, evidence("custom.industry"), user)).rejects.toThrow(named);
    await expect(poolStore.recordValue(ws, evidence("custom.industry"))).rejects.toThrow(named);
    expect(pool.connect).not.toHaveBeenCalled();
    expect(pool.inserts()).toEqual([]);
  });
});
