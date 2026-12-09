import { Hono } from "hono";
import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";
import type { AppEnv } from "../../app";

export type SendMailResult = { ok: true; proposalId: string } | { ok: false; error: string };
export type FollowUpDeps = {
  pool: pg.Pool;
  ai: AiRouter;
  proposeSendMail: (client: pg.PoolClient, input: unknown) => Promise<SendMailResult>;
  sentStyle: (userId: string) => Promise<{ subject: string; snippet: string }[]>;
};

export function followUpRoutes(deps: FollowUpDeps): Hono<AppEnv> {
  void deps;
  throw new Error("not implemented");
}
