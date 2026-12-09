import type { CustomFieldType } from "@mycrm/shared";
import { RECORD_FIELDS } from "../evidence";

export const KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const OBJECTS = ["contacts", "companies", "deals"] as const;
export const TYPES: readonly string[] = ["text", "number", "date", "choice"];

const NUMBER = /^-?\d{1,12}(\.\d{1,6})?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const snake = (name: string): string => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export function isBuiltInField(object: string, key: string): boolean {
  return (RECORD_FIELDS[object] ?? []).some((f) => f.toLowerCase() === key || snake(f) === key);
}

export type DefinitionInput = {
  object: (typeof OBJECTS)[number];
  key: string;
  label: string;
  type: CustomFieldType;
  choices: string[] | null;
};

export function parseDefinition(body: unknown): DefinitionInput | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.object !== "string" || !(OBJECTS as readonly string[]).includes(b.object)) return null;
  if (typeof b.key !== "string" || typeof b.label !== "string" || typeof b.type !== "string") return null;
  const object = b.object as DefinitionInput["object"];
  const key = b.key.trim().toLowerCase();
  const label = b.label.trim();
  if (!KEY_PATTERN.test(key) || isBuiltInField(object, key)) return null;
  if (label.length < 1 || label.length > 100 || !TYPES.includes(b.type)) return null;
  const type = b.type as CustomFieldType;
  if (type !== "choice") return b.choices === undefined || b.choices === null ? { object, key, label, type, choices: null } : null;
  if (!Array.isArray(b.choices) || b.choices.length < 1 || b.choices.length > 20) return null;
  const choices: string[] = [];
  for (const c of b.choices as unknown[]) {
    if (typeof c !== "string") return null;
    const t = c.trim();
    if (t.length < 1 || t.length > 100 || choices.includes(t)) return null;
    choices.push(t);
  }
  return { object, key, label, type, choices };
}

// Returns the value to store, or null when it does not fit the type.
export function validateCustomValue(type: string, choices: readonly string[] | null, value: string): string | null {
  if (type === "text") {
    const t = value.trim();
    return t.length >= 1 && t.length <= 1000 ? t : null;
  }
  if (type === "number") return NUMBER.test(value) ? value : null;
  if (type === "date") {
    const m = DATE.exec(value);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const at = new Date(Date.UTC(y, mo - 1, d));
    return at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d ? value : null;
  }
  if (type === "choice") return choices?.includes(value) ? value : null;
  return null;
}
