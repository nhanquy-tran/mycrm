import type { AiEgressRowView } from "@mycrm/shared";
import type { InWorkspace } from "../cost/index.ts";

export type EgressQuery = { from?: string; to?: string; task?: string; limit?: number; before?: string };

export function listEgress(
  _deps: { inWorkspace: InWorkspace },
  _workspaceId: string,
  _query: EgressQuery,
): Promise<{ rows: AiEgressRowView[]; next: string | null }> {
  return Promise.reject(new Error("not implemented"));
}
