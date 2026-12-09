/* eslint-disable @typescript-eslint/no-unused-vars -- stubs until implemented */
import type { Hono } from "hono";
import type pg from "pg";
import type { AuditEventView, ActorKind } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import type { SessionConfig } from "../workspaces";

export type AuditQuery = {
  actorKind?: ActorKind;
  actorId?: string;
  table?: string;
  from?: Date;
  to?: Date;
  before?: { occurredAt: string; id: string };
  limit: number;
};

export type AuditStore = {
  // returns up to query.limit + 1 events, newest first; the route derives nextCursor
  list(workspaceId: string, query: AuditQuery): Promise<AuditEventView[]>;
};

export function auditRoutes(_pool: pg.Pool, _config: SessionConfig, _store?: AuditStore): Hono<AppEnv> {
  throw new Error("not implemented");
}

// findings look like "no audit trigger: widgets"
export async function checkAuditCoverage(_pool: pg.Pool, _schema?: string): Promise<string[]> {
  throw new Error("not implemented");
}
