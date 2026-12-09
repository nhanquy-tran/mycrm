/* eslint-disable @typescript-eslint/no-unused-vars -- stubs until the developer implements them */
import type pg from "pg";

export type Mode = "single" | "multi";

export function readMode(_env: Record<string, string | undefined>): Mode {
  throw new Error("not implemented");
}

export async function signInWithIdentity(
  _client: pg.PoolClient,
  _mode: Mode,
  _identity: { subject: string; email: string; name: string | null },
): Promise<{ user_id: string; workspace_id: string } | undefined> {
  throw new Error("not implemented");
}
