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
  getValues: (object: CustomFieldObject, recordId: string) => Promise<CustomisationResult<CustomValue[]>>;
  setValue: (
    object: CustomFieldObject,
    recordId: string,
    key: string,
    value: string | null,
  ) => Promise<CustomisationResult<{ key: string; value: string | null }>>;
};

export function createCustomisationApi(_fetchFn: typeof fetch = (...args) => fetch(...args)): CustomisationApi {
  throw new Error("not implemented");
}
