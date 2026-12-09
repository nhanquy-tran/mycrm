/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
export type ImportObject = "contacts" | "companies" | "deals";

export interface ColumnMapping {
  object: ImportObject;
  columns: Record<number, string>;
  unknownColumns: number[];
}

export interface Template {
  source: "pipedrive" | "hubspot";
  object: ImportObject;
  columns: Record<string, string>;
}

export type MappingResult =
  | { ok: true; mapping: ColumnMapping }
  | { ok: false; code: "duplicate_target" | "unknown_column" | "invalid_target" | "missing_required_mapping" };

export interface BuildMappingOptions {
  object?: ImportObject;
  template?: Template;
  overrides?: Record<number, string>;
}

export function buildMapping(_header: string[], _options: BuildMappingOptions): MappingResult {
  throw new Error("not implemented");
}
