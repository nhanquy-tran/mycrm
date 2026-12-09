/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
export type CsvResult =
  | { ok: true; header: string[]; rows: string[][]; delimiter: "," | ";" }
  | { ok: false; code: "empty" | "too_large" | "too_many_rows" | "malformed_csv" | "invalid_encoding" };

export function parseCsv(_input: string | Uint8Array): CsvResult {
  throw new Error("not implemented");
}
