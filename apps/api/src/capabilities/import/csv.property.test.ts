import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";

// Fixed seed so CI is deterministic; fast-check prints the seed and path of any counterexample.
const SEED = 20261210;
const runs = (numRuns: number) => ({ seed: SEED, numRuns });

const CODES = ["empty", "too_large", "too_many_rows", "malformed_csv", "invalid_encoding"];
const cellChars = fc.constantFrom("a", "B", "z", "1", " ", ",", ";", '"', "\n", "\r", "é", "ß", "😀", "\t", "'", "=");
const cell = fc.string({ unit: cellChars, maxLength: 8 });

type Table = { header: string[]; rows: string[][] };
const table: fc.Arbitrary<Table> = fc.integer({ min: 1, max: 5 }).chain((cols) =>
  fc.record({
    header: fc.array(cell, { minLength: cols, maxLength: cols }),
    rows: fc.array(fc.array(cell, { minLength: cols, maxLength: cols }), { minLength: 1, maxLength: 6 }),
  }),
);

const needsQuotes = (value: string): boolean => value === "" || /[",;\r\n]/.test(value);
const quote = (value: string, force: boolean): string => (force || needsQuotes(value) ? `"${value.replace(/"/g, '""')}"` : value);

const serializer: fc.Arbitrary<Serializer> = fc.record({
  delimiter: fc.constantFrom<"," | ";">(",", ";"),
  eol: fc.constantFrom("\n", "\r\n"),
  trailingEol: fc.boolean(),
  bom: fc.boolean(),
  forceQuotes: fc.array(fc.boolean(), { minLength: 64, maxLength: 64 }),
});

type Serializer = { delimiter: "," | ";"; eol: string; trailingEol: boolean; bom: boolean; forceQuotes: boolean[] };

function serialize(t: Table, s: Serializer): string {
  let n = 0;
  const line = (cells: string[]) => cells.map((c) => quote(c, s.forceQuotes[n++ % 64] ?? false)).join(s.delimiter);
  const body = [line(t.header), ...t.rows.map(line)].join(s.eol);
  return (s.bom ? "﻿" : "") + body + (s.trailingEol ? s.eol : "");
}

describe("csv reader properties", () => {
  it("IMP-04 any text or bytes answers a result and never throws", () => {
    const input = fc.oneof(fc.string({ unit: "binary", maxLength: 200 }), fc.string({ unit: cellChars, maxLength: 200 }), fc.uint8Array({ maxLength: 200 }));
    fc.assert(
      fc.property(input, (value) => {
        const result = parseCsv(value);
        if (result.ok) {
          expect(result.rows.length).toBeGreaterThan(0);
          expect([",", ";"]).toContain(result.delimiter);
        } else {
          expect(CODES).toContain(result.code);
          expect(Object.keys(result).sort()).toEqual(["code", "ok"]);
        }
      }),
      runs(500),
    );
  });

  it("IMP-01 rows written with RFC 4180 quoting read back as the same cells", () => {
    fc.assert(
      fc.property(table, serializer, fc.boolean(), (t, s, asBytes) => {
        const text = serialize(t, s);
        const result = parseCsv(asBytes ? new TextEncoder().encode(text) : text);
        expect(result).toMatchObject({ ok: true, header: t.header, rows: t.rows });
        if (result.ok && t.header.length > 1) expect(result.delimiter).toBe(s.delimiter);
      }),
      runs(300),
    );
  });

  it("IMP-02 the delimiter is the one the header line uses more often outside quotes", () => {
    const token = fc.constantFrom("a", ",", ";", '"x,;"');
    fc.assert(
      fc.property(fc.array(token, { minLength: 1, maxLength: 12 }), (tokens) => {
        const header = tokens.join("");
        const commas = tokens.filter((t) => t === ",").length;
        const semicolons = tokens.filter((t) => t === ";").length;
        const result = parseCsv(`${header}\nv`);
        const expected = semicolons > commas ? ";" : ",";
        if (result.ok) expect(result.delimiter).toBe(expected);
        else expect(result.code).toBe("malformed_csv");
      }),
      runs(300),
    );
  });

  it("IMP-03 any row count reads up to 20,000 data rows and refuses one more", () => {
    fc.assert(
      fc.property(fc.oneof(fc.integer({ min: 1, max: 50 }), fc.integer({ min: 19_995, max: 20_005 })), fc.constantFrom("\n", "\r\n"), (n, eol) => {
        const result = parseCsv("a" + eol + `1${eol}`.repeat(n));
        if (n <= 20_000) expect(result.ok && result.rows.length).toBe(n);
        else expect(result).toEqual({ ok: false, code: "too_many_rows" });
      }),
      runs(20),
    );
  });

  it("IMP-03 the size limit counts UTF-8 bytes for text and bytes alike", () => {
    const limit = 10 * 1024 * 1024;
    fc.assert(
      fc.property(fc.integer({ min: -3, max: 3 }), fc.boolean(), (delta, asBytes) => {
        // two-byte characters make the string length differ from the byte length
        const pad = "é".repeat(limit / 4);
        const text = "a\n" + pad + "x".repeat(limit - 2 - pad.length * 2 + delta);
        const bytes = new TextEncoder().encode(text);
        expect(bytes.length).toBe(limit + delta);
        const result = parseCsv(asBytes ? bytes : text);
        if (delta > 0) expect(result).toEqual({ ok: false, code: "too_large" });
        else expect(result.ok).toBe(true);
      }),
      runs(6),
    );
  });
});
