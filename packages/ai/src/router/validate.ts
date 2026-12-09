import type { ValidationResult, Validator } from "./types.ts";

const fail = (path: string, reason: string): ValidationResult<never> => ({ ok: false, path, reason });

const prefix = (key: string, r: ValidationResult<never>): ValidationResult<never> =>
  r.ok ? r : { ok: false, path: r.path ? `${key}.${r.path}` : key, reason: r.reason };

const primitive =
  <T>(type: "string" | "number" | "boolean"): (() => Validator<T>) =>
  () =>
  (value) =>
    typeof value === type && !(type === "number" && !Number.isFinite(value))
      ? { ok: true, value: value as T }
      : fail("", `expected ${type}`);

export const string = primitive<string>("string");
export const number = primitive<number>("number");
export const boolean = primitive<boolean>("boolean");

export const literal =
  <T extends string>(...values: T[]): Validator<T> =>
  (value) =>
    typeof value === "string" && (values as string[]).includes(value)
      ? { ok: true, value: value as T }
      : fail("", `expected one of ${values.join(", ")}`);

export const array =
  <T>(item: Validator<T>): Validator<T[]> =>
  (value) => {
    if (!Array.isArray(value)) return fail("", "expected array");
    const out: T[] = [];
    for (let i = 0; i < value.length; i++) {
      const r = item(value[i]);
      if (!r.ok) return prefix(String(i), r);
      out.push(r.value);
    }
    return { ok: true, value: out };
  };

export const optional =
  <T>(item: Validator<T>): Validator<T | undefined> =>
  (value) =>
    value === undefined ? { ok: true, value: undefined } : item(value);

export const nullable =
  <T>(item: Validator<T>): Validator<T | null> =>
  (value) =>
    value === null ? { ok: true, value: null } : item(value);

export const object =
  <T>(shape: { [K in keyof T]: Validator<T[K]> }): Validator<T> =>
  (value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return fail("", "expected object");
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(shape)) {
      const r = (shape as Record<string, Validator<unknown>>)[key]?.(source[key]);
      if (!r) continue;
      if (!r.ok) return prefix(key, r);
      if (r.value !== undefined) out[key] = r.value;
    }
    return { ok: true, value: out as T };
  };
