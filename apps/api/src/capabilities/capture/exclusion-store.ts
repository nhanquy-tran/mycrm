import type pg from "pg";
import type { ExclusionKind, ExclusionRuleView } from "@mycrm/shared";

export type ExclusionStore = {
  listExclusions: (workspaceId: string) => Promise<ExclusionRuleView[]>;
  addExclusion: (workspaceId: string, actorId: string, input: { kind: ExclusionKind; value: string }) => Promise<ExclusionRuleView>;
  removeExclusion: (workspaceId: string, actorId: string, id: string) => Promise<boolean>;
};

export function pgExclusionStore(pool: pg.Pool): ExclusionStore {
  const notImplemented = (): never => {
    void pool;
    throw new Error("not implemented");
  };
  return { listExclusions: notImplemented, addExclusion: notImplemented, removeExclusion: notImplemented };
}
