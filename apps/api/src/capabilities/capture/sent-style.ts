import type pg from "pg";

export type StyleSample = { subject: string; snippet: string };

export async function listSentStyle(pool: pg.Pool, workspaceId: string, userId: string): Promise<StyleSample[]> {
  void [pool, workspaceId, userId];
  throw new Error("not implemented");
}
