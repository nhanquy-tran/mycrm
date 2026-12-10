import type { ReactNode } from "react";
import type { WorkspaceRole } from "@mycrm/shared";
import type { HubspotApi } from "./hubspotApi";

export function HubspotPage(props: { role: WorkspaceRole; hubspotApi: HubspotApi }): ReactNode {
  void props;
  throw new Error("not implemented");
}
