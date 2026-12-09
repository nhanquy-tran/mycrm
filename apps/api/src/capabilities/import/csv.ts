export type CsvResult =
  | { ok: true; header: string[]; rows: string[][]; delimiter: "," | ";" }
  | { ok: false; code: "empty" | "too_large" | "too_many_rows" | "malformed_csv" | "invalid_encoding" };

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 20_000;

function decode(input: string | Uint8Array): { ok: true; text: string } | { ok: false; code: "too_large" | "invalid_encoding" } {
  if (typeof input === "string") {
    if (new TextEncoder().encode(input).length > MAX_BYTES) return { ok: false, code: "too_large" };
    return { ok: true, text: input.startsWith("﻿") ? input.slice(1) : input };
  }
  if (input.length > MAX_BYTES) return { ok: false, code: "too_large" };
  try {
    // the decoder drops a leading BOM by default
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(input) };
  } catch {
    return { ok: false, code: "invalid_encoding" };
  }
}

function detectDelimiter(text: string): "," | ";" {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === "\n" || ch === "\r") break;
      if (ch === ",") commas++;
      else if (ch === ";") semicolons++;
    }
  }
  return semicolons > commas ? ";" : ",";
}

export function parseCsv(input: string | Uint8Array): CsvResult {
  const decoded = decode(input);
  if (!decoded.ok) return decoded;
  const text = decoded.text;
  const delimiter = detectDelimiter(text);

  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let inQuotes = false;
  let afterQuote = false;
  let tooMany = false;

  const endRecord = (): void => {
    record.push(field);
    const blank = record.length === 1 && record[0] === "" && !quoted;
    if (!blank) records.push(record);
    if (records.length > MAX_ROWS + 1) tooMany = true;
    record = [];
    field = "";
    quoted = false;
    afterQuote = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (inQuotes) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else field += ch;
      continue;
    }
    if (ch === delimiter) {
      record.push(field);
      field = "";
      quoted = false;
      afterQuote = false;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text.charAt(i + 1) === "\n") i++;
      endRecord();
      if (tooMany) return { ok: false, code: "too_many_rows" };
    } else if (ch === '"') {
      if (field !== "" || quoted) return { ok: false, code: "malformed_csv" };
      inQuotes = true;
      quoted = true;
    } else if (afterQuote) {
      return { ok: false, code: "malformed_csv" };
    } else field += ch;
  }
  if (inQuotes) return { ok: false, code: "malformed_csv" };
  if (field !== "" || quoted || record.length > 0) endRecord();
  if (tooMany) return { ok: false, code: "too_many_rows" };

  const [header, ...rows] = records;
  if (!header || rows.length === 0) return { ok: false, code: "empty" };
  return { ok: true, header, rows, delimiter };
}
