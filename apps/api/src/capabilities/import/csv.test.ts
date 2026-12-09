import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";

describe("csv reader", () => {
  it("IMP-01 quotes, embedded newlines, BOM and CRLF are read exactly", () => {
    const text = '﻿name,note\r\n"Ann ""A"" Lee","line1\nline2"\r\n\r\nBob,plain';
    for (const input of [text, new TextEncoder().encode(text)]) {
      const result = parseCsv(input);
      expect(result).toMatchObject({
        ok: true,
        header: ["name", "note"],
        rows: [
          ['Ann "A" Lee', "line1\nline2"],
          ["Bob", "plain"],
        ],
      });
    }
  });

  it("IMP-02 a semicolon file and a comma file with a semicolon in quotes", () => {
    expect(parseCsv("a;b;c\n1;2;3")).toMatchObject({ ok: true, delimiter: ";", rows: [["1", "2", "3"]] });
    expect(parseCsv('a,b\n"x;y;z",2')).toMatchObject({ ok: true, delimiter: ",", rows: [["x;y;z", "2"]] });
  });

  it("IMP-03 at the limits it reads, one over it refuses", () => {
    const rows = (n: number): string => "a\n" + "1\n".repeat(n);
    const bytes = (n: number): Uint8Array => new TextEncoder().encode("a\n" + "x".repeat(n - 2));
    const limit = 10_485_760; // 10 MiB = 10 * 1024 * 1024

    const atRows = parseCsv(rows(20_000));
    expect(atRows.ok).toBe(true);
    if (atRows.ok) expect(atRows.rows).toHaveLength(20_000);
    expect(parseCsv(rows(20_001))).toEqual({ ok: false, code: "too_many_rows" });
    expect(parseCsv(bytes(limit)).ok).toBe(true);
    expect(parseCsv(bytes(limit + 1))).toEqual({ ok: false, code: "too_large" });
  });

  it("IMP-04 each unreadable input has its code", () => {
    const cases: Array<[string | Uint8Array, string]> = [
      ["", "empty"],
      ["a,b\n", "empty"],
      ['a,b\n"open,1', "malformed_csv"],
      ['a,b\nx"y,1', "malformed_csv"],
      [Uint8Array.from([0x61, 0x2c, 0x62, 0x0a, 0xff, 0xfe]), "invalid_encoding"],
    ];
    for (const [input, code] of cases) {
      const result = parseCsv(input);
      expect(result).toEqual({ ok: false, code });
      expect(result).not.toHaveProperty("rows");
    }
  });
});
