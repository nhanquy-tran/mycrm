import type pg from "pg";
import type { Actor } from "@mycrm/shared";

export const RECORD_TABLES = ["contacts", "companies"] as const;

export type EvidenceInput = {
  recordTable: string;
  recordId: string;
  field: string;
  value: string | null;
  sourceType: string;
  sourceId: string;
  quote: string;
  model: string;
  task: string;
  confidence: number;
};

export type EvidenceView = EvidenceInput & { id: string; createdAt: string };

export type EvidenceStore = {
  insertValue(workspaceId: string, input: EvidenceInput, actor?: Actor): Promise<EvidenceView>;
  listValues(
    workspaceId: string,
    query: { recordTable: string; recordId: string; field: string },
  ): Promise<EvidenceView[]>;
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const pgEvidenceStore = (_pool: pg.Pool): EvidenceStore => ({
  insertValue: async () => {
    throw new Error("not implemented");
  },
  listValues: async () => {
    throw new Error("not implemented");
  },
});
