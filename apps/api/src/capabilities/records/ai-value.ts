import type pg from "pg";
import type { EvidenceInput } from "../evidence";

export type ApplyAiValueOptions = { admitted: boolean; client?: pg.PoolClient };
export type ApplyAiValueResult = { applied: boolean; reason?: "locked" };

export type ApplyAiValue = (
  pool: pg.Pool,
  workspaceId: string,
  input: EvidenceInput,
  options: ApplyAiValueOptions,
) => Promise<ApplyAiValueResult>;

export const applyAiValue: ApplyAiValue = async () => {
  throw new Error("not implemented");
};
