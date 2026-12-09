import type { CustomFieldObject, CustomFieldType, CustomValue, FieldDefinition } from "@mycrm/shared";

export type CustomisationResult<T> = { kind: "ok"; value: T } | { kind: "not_found" } | { kind: "error"; message: string };

export type NewField = {
  object: CustomFieldObject;
  key: string;
  label: string;
  type: CustomFieldType;
  choices?: string[];
};

export type CustomisationApi = {
  listFields: (object: CustomFieldObject) => Promise<CustomisationResult<FieldDefinition[]>>;
  createField: (input: NewField) => Promise<CustomisationResult<FieldDefinition>>;
  deleteField: (id: string, confirmKey: string) => Promise<CustomisationResult<null>>;
  describeField: (sentence: string) => Promise<CustomisationResult<{ id: string; summary: string }>>;
  getValues: (object: CustomFieldObject, recordId: string) => Promise<CustomisationResult<CustomValue[]>>;
  setValue: (
    object: CustomFieldObject,
    recordId: string,
    key: string,
    value: string | null,
  ) => Promise<CustomisationResult<{ key: string; value: string | null }>>;
};

const GENERIC = "Something went wrong. Please try again.";

const STATUS_MESSAGES: Record<number, string> = {
  400: "Check the fields and try again.",
  403: "Your role can't change fields.",
  503: "mycrm is unavailable right now. Please try again shortly.",
};

async function messageFor(res: Response): Promise<string> {
  if (res.status === 409) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    if (body?.error === "duplicate") return "A field with this key already exists.";
    if (body?.error === "limit_reached") return "This object already has 50 fields.";
    return GENERIC;
  }
  return STATUS_MESSAGES[res.status] ?? GENERIC;
}

export function createCustomisationApi(fetchFn: typeof fetch = (...args) => fetch(...args)): CustomisationApi {
  async function call<T>(path: string, init: RequestInit, ok: number, parse: (body: unknown) => T): Promise<CustomisationResult<T>> {
    try {
      const res = await fetchFn(path, { credentials: "same-origin", ...init });
      if (res.status === 404) return { kind: "not_found" };
      if (res.status !== ok) return { kind: "error", message: await messageFor(res) };
      return { kind: "ok", value: parse(ok === 204 ? null : await res.json()) };
    } catch {
      return { kind: "error", message: GENERIC };
    }
  }
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const fields = <T>(body: unknown): T => {
    const list = (body as { fields?: unknown } | null)?.fields;
    if (!Array.isArray(list)) throw new Error("bad response");
    return list as T;
  };
  const base = "/api/customisation";
  return {
    listFields: (object) => call(`${base}/fields?object=${encodeURIComponent(object)}`, {}, 200, fields<FieldDefinition[]>),
    createField: (input) => call(`${base}/fields`, json("POST", input), 201, (b) => b as FieldDefinition),
    deleteField: (id, confirmKey) => call(`${base}/fields/${encodeURIComponent(id)}`, json("DELETE", { confirmKey }), 204, () => null),
    describeField: () => {
      throw new Error("not implemented");
    },
    getValues: (object, recordId) =>
      call(`${base}/values/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}`, {}, 200, fields<CustomValue[]>),
    setValue: (object, recordId, key, value) =>
      call(
        `${base}/values/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}/${encodeURIComponent(key)}`,
        json("PUT", { value }),
        200,
        (b) => b as { key: string; value: string | null },
      ),
  };
}
