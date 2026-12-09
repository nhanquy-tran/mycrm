/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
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

export function mapRows(_mapping: ColumnMapping, _rows: string[][], _headerLength?: number): { records: MappedRow[]; errors: RowError[] } {
  throw new Error("not implemented");
}
