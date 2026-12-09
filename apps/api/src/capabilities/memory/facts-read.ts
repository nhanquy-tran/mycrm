import type { FactsPage } from "@mycrm/shared";
import type pg from "pg";

export type FactsPageQuery = { subjectType: string; subjectId: string; asOf?: string; cursor?: string };

export async function listFactsPage(_pool: pg.Pool, _workspaceId: string, _query: FactsPageQuery): Promise<FactsPage> {
  throw new Error("not implemented");
}
