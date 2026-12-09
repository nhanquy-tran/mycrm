import type pg from "pg";

export type PurgeCounts = { calendarEvents: number; heldMail: number; syncCursors: number };

export async function purgeMailboxData(client: pg.PoolClient, workspaceId: string, accountEmail: string): Promise<PurgeCounts> {
  void [client, workspaceId, accountEmail];
  throw new Error("not implemented");
}

export async function mailboxDataImpact(client: pg.PoolClient, workspaceId: string, accountEmail: string): Promise<PurgeCounts> {
  void [client, workspaceId, accountEmail];
  throw new Error("not implemented");
}
