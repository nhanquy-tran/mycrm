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

const TARGETS: Record<ImportObject, string[]> = {
  contacts: ["first_name", "last_name", "name", "email", "phone", "title", "company_name"],
  companies: ["name", "domain"],
  deals: ["name", "amount", "stage_name", "company_name", "contact_name"],
};

const REQUIRED: Record<ImportObject, string[]> = {
  contacts: ["first_name", "name"],
  companies: ["name"],
  deals: ["name"],
};

const CUSTOM_KEY = /^custom\.[a-z][a-z0-9_]{0,39}$/;

function validTarget(object: ImportObject, target: string): boolean {
  return TARGETS[object].includes(target) || CUSTOM_KEY.test(target);
}

export function buildMapping(header: string[], options: BuildMappingOptions): MappingResult {
  const object = options.object ?? options.template?.object;
  if (!object) return { ok: false, code: "missing_required_mapping" };

  const overrides = new Map<number, string>();
  for (const [key, target] of Object.entries(options.overrides ?? {})) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= header.length) return { ok: false, code: "unknown_column" };
    if (!validTarget(object, target)) return { ok: false, code: "invalid_target" };
    overrides.set(index, target);
  }

  const columns: Record<number, string> = {};
  const unknownColumns: number[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < header.length; i++) {
    const cell = (header[i] ?? "").trim().toLowerCase();
    const fromTemplate = options.template && Object.hasOwn(options.template.columns, cell) ? options.template.columns[cell] : undefined;
    const target = overrides.get(i) ?? fromTemplate;
    if (target === undefined) {
      unknownColumns.push(i);
      continue;
    }
    if (!validTarget(object, target)) return { ok: false, code: "invalid_target" };
    if (seen.has(target)) return { ok: false, code: "duplicate_target" };
    seen.add(target);
    columns[i] = target;
  }

  if (!REQUIRED[object].some((target) => seen.has(target))) return { ok: false, code: "missing_required_mapping" };
  return { ok: true, mapping: { object, columns, unknownColumns } };
}
