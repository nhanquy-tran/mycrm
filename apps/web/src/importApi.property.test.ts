import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseCsv } from "../../api/src/capabilities/import/csv";
import { readCsvHeader } from "./importApi";

// Fixed seed so CI is deterministic; fast-check prints the seed and path of any counterexample.
const runs = (numRuns: number) => ({ seed: 20261210, numRuns });

const chars = fc.constantFrom("a", "Z", "1", " ", ",", ";", '"', "\n", "\r", "é", "😀", "\t", "﻿");
const cellChars = fc.constantFrom("a", "Z", "1", " ", ",", ";", '"', "\n", "\r", "é", "😀", "\t");
const cell = fc.string({ unit: cellChars, maxLength: 8 });

const quote = (value: string, force: boolean): string => (force || value === "" || /[",;\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

const wellFormed = fc.integer({ min: 1, max: 5 }).chain((cols) =>
  fc.record({
    header: fc.array(cell, { minLength: cols, maxLength: cols }),
    row: fc.array(cell, { minLength: cols, maxLength: cols }),
    delimiter: fc.constantFrom(",", ";"),
    eol: fc.constantFrom("\n", "\r\n"),
    bom: fc.boolean(),
    force: fc.boolean(),
  }),
);

describe("browser CSV header reader properties", () => {
  it("IMP-50 any text gives trimmed header cells or null and never throws", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: chars, maxLength: 120 }), fc.string({ unit: "binary", maxLength: 120 })), (text) => {
        const header = readCsvHeader(text);
        if (header === null) return;
        expect(header.length).toBeGreaterThan(0);
        expect(header.some((c) => c !== "")).toBe(true);
        for (const c of header) expect(c).toBe(c.trim());
      }),
      runs(500),
    );
  });

  it("IMP-50 a well-formed file gives the server's header cells, trimmed, by column index", () => {
    fc.assert(
      fc.property(wellFormed, (f) => {
        const line = (cells: string[]) => cells.map((c) => quote(c, f.force)).join(f.delimiter);
        const text = (f.bom ? "﻿" : "") + line(f.header) + f.eol + line(f.row);
        const server = parseCsv(text);
        expect(server.ok).toBe(true);
        const browser = readCsvHeader(text);
        if (f.header.every((c) => c.trim() === "")) expect(browser).toBeNull();
        else expect(browser).toEqual(f.header.map((c) => c.trim()));
      }),
      runs(300),
    );
  });

  it("IMP-50 whenever the server reads a file the browser header agrees with it or refuses", () => {
    fc.assert(
      fc.property(fc.string({ unit: chars, maxLength: 120 }), (text) => {
        const server = parseCsv(text);
        if (!server.ok) return;
        const browser = readCsvHeader(text);
        if (browser !== null) expect(browser).toEqual(server.header.map((c) => c.trim()));
      }),
      runs(1000),
    );
  });
});
