import { afterEach, describe, expect, it, vi } from "vitest";
import type { ColumnMapping } from "./mapping";
import { mapRows } from "./rows";

const deals: ColumnMapping = { object: "deals", columns: { 0: "name", 1: "amount" }, unknownColumns: [] };

describe("row mapping", () => {
  afterEach(() => vi.restoreAllMocks());

  it("IMP-10 values are trimmed, blanks dropped and a name split", () => {
    const mapping: ColumnMapping = { object: "contacts", columns: { 0: "name", 1: "email", 2: "custom.plan" }, unknownColumns: [] };
    const { records, errors } = mapRows(mapping, [["  Ann Lee ", "ann@x.com", " pro "], ["Bob", "  ", ""]]);
    expect(errors).toEqual([]);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ row: 1, object: "contacts", fields: { first_name: "Ann", last_name: "Lee", email: "ann@x.com" }, custom: { plan: "pro" } });
    expect(records[1]?.row).toBe(2);
    expect(records[1]?.fields.first_name).toBe("Bob");
    expect(records[1]?.fields).not.toHaveProperty("email");
    expect(records[1]?.custom).not.toHaveProperty("plan");
  });

  it("IMP-11 bad rows are reported, good rows survive", () => {
    const { records, errors } = mapRows(deals, [["Big", "1200.50"], ["Short"], ["", "50"], ["Neg", "-5"], ["Text", "12abc"], ["Euro", "€ 99,5"]]);
    expect(records.map((r) => [r.row, r.fields.amount])).toEqual([
      [1, "1200.50"],
      [6, "99.50"],
    ]);
    expect(errors).toEqual([
      { row: 2, code: "column_count" },
      { row: 3, column: 0, code: "missing_required" },
      { row: 4, column: 1, code: "invalid_value" },
      { row: 5, column: 1, code: "invalid_value" },
    ]);
  });

  it("IMP-12 an error for a secret-looking cell holds no cell text", () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const { errors } = mapRows(deals, [["", "secret-token-123"], ["Deal", "secret-amount-456"]]);
    expect(errors).toHaveLength(2);
    const text = JSON.stringify(errors);
    expect(text).not.toContain("secret-token-123");
    expect(text).not.toContain("secret-amount-456");
    for (const e of errors) expect(Object.keys(e).every((k) => ["row", "column", "code"].includes(k))).toBe(true);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
