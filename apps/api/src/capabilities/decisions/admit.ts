import type pg from "pg";
import type { Actor, Admission } from "@mycrm/shared";

export type AdmitRequest = { workspaceId: string; actor: Actor; actionClass: string };

export async function admit(_client: Pick<pg.PoolClient, "query">, _request: AdmitRequest): Promise<Admission> {
  throw new Error("not implemented");
}
