import type { WorkspaceRole } from "@mycrm/shared";
import type { AutonomyApi } from "./api";

export function AutonomyPage(props: { role: WorkspaceRole; autonomy: AutonomyApi }): never {
  throw new Error(`not implemented: ${props.role}`);
}
