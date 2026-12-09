import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";

export type CaptureItemInput = {
  sourceId: string;
  sender: string;
  subject: string | null;
  snippet: string | null;
};

export type CaptureStore = {
  insertHeldItem(workspaceId: string, item: CaptureItemInput): Promise<void>;
  processHeldItem(workspaceId: string, sourceId: string): Promise<void>;
};

export function pgCaptureStore(pool: pg.Pool, ai: AiRouter): CaptureStore {
  void pool;
  void ai;
  return {
    insertHeldItem: () => Promise.reject(new Error("not implemented")),
    processHeldItem: () => Promise.reject(new Error("not implemented")),
  };
}
