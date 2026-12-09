import { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { pgEvidenceStore, type EvidenceStore } from "./store";

export function evidenceRoutes(pool: pg.Pool, store: EvidenceStore = pgEvidenceStore(pool)): Hono<AppEnv> {
  void store;
  throw new Error("not implemented");
}
