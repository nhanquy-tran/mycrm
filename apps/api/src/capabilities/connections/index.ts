import { Hono } from "hono";
import type pg from "pg";
import type { SessionConfig } from "../workspaces";

export type Who = { workspaceId: string; userId: string };
export type StoredConnection = {
  provider: "google";
  accountEmail: string;
  scopes: string[];
  refreshTokenCiphertext: string;
  status: "active" | "error";
  connectedAt: Date;
};
export type ConnectionStore = {
  get(who: Who): Promise<StoredConnection | null>;
  upsert(who: Who, row: { accountEmail: string; scopes: string[]; refreshTokenCiphertext: string }): Promise<void>;
  list(who: Who): Promise<StoredConnection[]>;
  remove(who: Who): Promise<boolean>;
};
export type ConnectionDeps = {
  pool: pg.Pool;
  session: SessionConfig;
  encryptionKey: Buffer;
  google: { config: { clientId: string; clientSecret: string; publicUrl: string } | null; fetch: typeof fetch };
  store?: ConnectionStore;
};

export function connectionRoutes(deps: ConnectionDeps): Hono {
  void deps;
  return new Hono();
}

export async function readRefreshToken(
  deps: { pool: pg.Pool; encryptionKey: Buffer },
  who: Who,
  actor?: { kind: "person" | "system"; id: string | null },
): Promise<string> {
  void [deps, who, actor];
  throw new Error("not implemented");
}
