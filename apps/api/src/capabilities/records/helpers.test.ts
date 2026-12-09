import { describe, expect, it } from "vitest";
import { HttpError, readFields, type Field } from "./helpers";

const FIELDS: Field[] = [
  { column: "name", keys: ["name"], required: true, kind: "text" },
  { column: "position", keys: ["position"], notNull: true, kind: "int" },
  { column: "amount", keys: ["amount"], kind: "amount" },
];

describe("readFields", () => {
  it("REC-28 rejects null for a not-null field on create and patch", () => {
    expect(() => readFields({ name: "A", position: null }, FIELDS, false)).toThrow(HttpError);
    expect(() => readFields({ position: null }, FIELDS, true)).toThrow(HttpError);
  });

  it("REC-28 a not-null field stays optional when absent", () => {
    expect(readFields({ name: "A" }, FIELDS, false)).toEqual({ name: "A" });
    expect(readFields({ position: 3 }, FIELDS, true)).toEqual({ position: 3 });
  });

  it("REC-28 a nullable field may still be cleared", () => {
    expect(readFields({ amount: null }, FIELDS, true)).toEqual({ amount: null });
  });
});
