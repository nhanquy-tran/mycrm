import type { Actor } from "@mycrm/shared";
import type pg from "pg";

export type FactInput = {
  subjectType: string;
  subjectId: string;
  predicate: string;
  object: string;
  source: "person" | "ai";
  evidenceId?: string | null;
  validFrom?: Date | string;
};

export type FactView = {
  id: string;
  subjectType: string;
  subjectId: string;
  predicate: string;
  object: string;
  validFrom: string;
  validTo: string | null;
  recordedAt: string;
  retiredAt: string | null;
  source: "person" | "ai";
  evidenceId: string | null;
};

export type AssertOutcome = "created" | "retired_previous" | "unchanged" | "kept_person";

export type MemoryStore = {
  assertFact(workspaceId: string, input: FactInput, actor: Actor): Promise<{ outcome: AssertOutcome; fact: FactView }>;
  listFactsAsOf(
    workspaceId: string,
    query: { subjectType: string; subjectId: string; asOf: Date | string },
  ): Promise<FactView[]>;
};

const notImplemented = (): never => {
  throw new Error("not implemented");
};

const stub: MemoryStore = {
  assertFact: notImplemented,
  listFactsAsOf: notImplemented,
};

export const memoryTx = (client: pg.PoolClient): MemoryStore => (client ? stub : stub);

export const pgMemoryStore = (pool: pg.Pool): MemoryStore => (pool ? stub : stub);
