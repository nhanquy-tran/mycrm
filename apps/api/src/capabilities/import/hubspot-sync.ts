import type pg from "pg";

export type HubspotSyncDeps = {
  pool: pg.Pool;
  encryptionKey: Buffer;
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  report?: (line: string) => void;
};

export async function runHubspotSyncTick(deps: HubspotSyncDeps): Promise<void> {
  void deps;
  throw new Error("not implemented");
}
