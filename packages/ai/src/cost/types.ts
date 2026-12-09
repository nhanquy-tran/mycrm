import type { PoolClient } from "pg";
import type { Actor } from "@mycrm/shared";

export type InWorkspace = <T>(workspaceId: string, fn: (client: PoolClient) => Promise<T>, actor?: Actor) => Promise<T>;
