import type { CustomFieldObject } from "@mycrm/shared";
import type { CustomisationApi } from "./customisationApi";

export function CustomFieldsPanel(_props: {
  object: CustomFieldObject;
  recordId: string;
  canWrite: boolean;
  canAdmin: boolean;
  api: CustomisationApi;
}) {
  throw new Error("not implemented");
}
