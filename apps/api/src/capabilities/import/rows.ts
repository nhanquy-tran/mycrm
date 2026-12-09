import type { ColumnMapping, ImportObject } from "./mapping";

export interface MappedRow {
  row: number;
  object: ImportObject;
  fields: Record<string, string>;
  custom: Record<string, string>;
}

export interface RowError {
  row: number;
  column?: number;
  code: "column_count" | "missing_required" | "invalid_value";
}

const AMOUNT = /^-?\d{1,12}([.,]\d{1,2})?$/;

function normalizeAmount(raw: string): string | null {
  const stripped = raw.replace(/\s+/g, "").replace(/^[$€]/, "");
  if (!AMOUNT.test(stripped) || stripped.startsWith("-")) return null;
  const [whole = "", decimals = ""] = stripped.replace(",", ".").split(".");
  return `${whole}.${decimals.padEnd(2, "0")}`;
}

export function mapRows(mapping: ColumnMapping, rows: string[][], headerLength?: number): { records: MappedRow[]; errors: RowError[] } {
  const mapped = Object.entries(mapping.columns).map(([index, target]) => ({ index: Number(index), target }));
  const expected = headerLength ?? Math.max(-1, ...mapped.map((m) => m.index), ...mapping.unknownColumns) + 1;
  const columnOf = (target: string): number | undefined => mapped.find((m) => m.target === target)?.index;
  const splitName = columnOf("first_name") === undefined;
  const requiredColumn = mapping.object === "contacts" ? (columnOf("first_name") ?? columnOf("name")) : columnOf("name");

  const records: MappedRow[] = [];
  const errors: RowError[] = [];

  rows.forEach((cells, offset) => {
    const row = offset + 1;
    if (cells.length !== expected) {
      errors.push({ row, code: "column_count" });
      return;
    }
    const fields: Record<string, string> = {};
    const custom: Record<string, string> = {};
    for (const { index, target } of mapped) {
      const value = (cells[index] ?? "").trim();
      if (value === "") continue;
      if (target.startsWith("custom.")) custom[target.slice(7)] = value;
      else fields[target] = value;
    }

    if (mapping.object === "contacts" && splitName && fields.name !== undefined) {
      const space = fields.name.indexOf(" ");
      fields.first_name = space === -1 ? fields.name : fields.name.slice(0, space);
      const last = space === -1 ? "" : fields.name.slice(space + 1).trim();
      if (last !== "") fields.last_name = last;
      delete fields.name;
    }

    const hasRequired = mapping.object === "contacts" ? fields.first_name !== undefined || fields.name !== undefined : fields.name !== undefined;
    if (!hasRequired) {
      errors.push(requiredColumn === undefined ? { row, code: "missing_required" } : { row, column: requiredColumn, code: "missing_required" });
      return;
    }

    if (fields.amount !== undefined) {
      const amount = normalizeAmount(fields.amount);
      if (amount === null) {
        errors.push({ row, column: columnOf("amount") ?? 0, code: "invalid_value" });
        return;
      }
      fields.amount = amount;
    }
    records.push({ row, object: mapping.object, fields, custom });
  });

  return { records, errors };
}
