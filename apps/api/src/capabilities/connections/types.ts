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
export type PurgeCounts = { calendarEvents: number; heldMail: number; syncCursors: number };
export type MailboxDataFn = (client: pg.PoolClient, workspaceId: string, accountEmail: string) => Promise<PurgeCounts>;
export type ClearSyncPauseFn = (client: pg.PoolClient, workspaceId: string) => Promise<void>;
export type ConnectionStore = {
  get(who: Who): Promise<StoredConnection | null>;
  upsert(
    who: Who,
    row: { accountEmail: string; scopes: string[]; refreshTokenCiphertext: string },
    purge?: MailboxDataFn,
  ): Promise<void>;
  list(who: Who): Promise<StoredConnection[]>;
  remove(who: Who, purge?: MailboxDataFn): Promise<string | null>;
};
export type ConnectionDeps = {
  pool: pg.Pool;
  session: SessionConfig;
  encryptionKey: Buffer;
  google: { config: { clientId: string; clientSecret: string; publicUrl: string } | null; fetch: typeof fetch };
  hubspot?: { fetch: typeof fetch; clearSyncPause: ClearSyncPauseFn };
  store?: ConnectionStore;
  afterConnect?: (who: Who) => Promise<void>;
  purgeMailboxData?: MailboxDataFn;
  mailboxDataImpact?: MailboxDataFn;
};
