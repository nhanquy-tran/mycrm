import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";
import type { CaptureStore } from "./store";

export type ReleaseStore = Pick<CaptureStore, "processHeldItem" | "listHeldSourceIds">;

// Stubs: the developer adds the parameters when implementing.
export type RunReleaseTick = (opts: { pool: pg.Pool; store: ReleaseStore; report?: (message: string) => void }) => Promise<void>;
export type CreateCaptureRouter = (opts: {
  pool: pg.Pool;
  env: Record<string, string | undefined>;
  encryptionKey: Buffer;
  fetch: typeof globalThis.fetch;
}) => AiRouter;

export const listHeldWorkspaces: (pool: pg.Pool) => Promise<string[]> = async () => {
  throw new Error("not implemented");
};

export const runReleaseTick: RunReleaseTick = async () => {
  throw new Error("not implemented");
};

export const createCaptureRouter: CreateCaptureRouter = () => {
  throw new Error("not implemented");
};
