import type pg from "pg";

export async function readHubspotToken(deps: { pool: pg.Pool; encryptionKey: Buffer }, workspaceId: string): Promise<string> {
  throw new Error(`not implemented: ${workspaceId} ${deps.encryptionKey.length}`);
}
