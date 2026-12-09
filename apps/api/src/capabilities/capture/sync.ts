/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
import type pg from "pg";
import type { CaptureStore } from "./store";
import type { CaptureSyncStore } from "./sync-store";

export type SyncTarget = { workspaceId: string; accountEmail: string };
export type GoogleClient = { clientId: string; clientSecret: string };

export async function refreshAccessToken(
  _deps: { fetch: typeof fetch } & GoogleClient,
  _refreshToken: string,
): Promise<string> {
  throw new Error("not implemented");
}

export async function syncGmail(
  _deps: { store: CaptureSyncStore; queue: Pick<CaptureStore, "insertHeldItem">; fetch: typeof fetch },
  _target: SyncTarget,
  _accessToken: string,
): Promise<void> {
  throw new Error("not implemented");
}

export async function syncCalendar(
  _deps: { store: CaptureSyncStore; fetch: typeof fetch; now?: () => Date },
  _target: SyncTarget,
  _accessToken: string,
): Promise<void> {
  throw new Error("not implemented");
}

export async function runSyncTick(_deps: {
  pool: pg.Pool;
  encryptionKey: Buffer;
  google: GoogleClient;
  fetch: typeof fetch;
}): Promise<void> {
  throw new Error("not implemented");
}
