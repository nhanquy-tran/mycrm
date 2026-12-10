import type { WorkspaceRole } from "@mycrm/shared";
import type { ImportApi } from "./importApi";

export function ImportPage(props: { role: WorkspaceRole; importApi: ImportApi }): never {
  void props;
  throw new Error("not implemented");
}
