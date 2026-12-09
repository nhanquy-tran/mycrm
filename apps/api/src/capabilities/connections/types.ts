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
