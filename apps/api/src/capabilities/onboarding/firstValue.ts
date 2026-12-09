import { Hono } from "hono";
import type pg from "pg";
import type { FirstValueView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { activeConnection } from "../connections";
import { listFirstValue } from "../records";
import { withWorkspace } from "../workspaces";

export type FirstValueDeps = { pool: pg.Pool; now?: () => Date };

const TARGET_SECONDS = 15 * 60;

export function firstValueRoutes(deps: FirstValueDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/onboarding/first-value", async (c) => {
    const session = c.get("session");
    const who = { workspaceId: session.workspaceId, userId: session.userId };
    try {
      const conn = await activeConnection(deps.pool, who);
      if (!conn) return c.json({ error: "not_connected" }, 404);
      const now = (deps.now ?? (() => new Date()))();
      const view = await withWorkspace(
        deps.pool,
        who.workspaceId,
        async (client): Promise<FirstValueView> => {
          await client.query("select set_config('app.user_id', $1, true)", [who.userId]);
          const job = await client.query<{ status: "running" | "done"; started_at: Date }>(
            "select status, started_at from onboarding_backfills where connection_id = $1 and workspace_id = $2 and user_id = $3",
            [conn.id, who.workspaceId, who.userId],
          );
          const { deals, contacts } = await listFirstValue(client);
          const row = job.rows[0];
          const elapsed = row ? Math.max(0, Math.floor((now.getTime() - row.started_at.getTime()) / 1000)) : null;
          const ready = deals.length > 0 || contacts.length > 0;
          return {
            ready,
            elapsedSeconds: elapsed,
            withinTarget: ready && elapsed !== null && elapsed <= TARGET_SECONDS,
            backfillStatus: row?.status ?? null,
            deals,
            contacts,
          };
        },
        { kind: "person", id: who.userId },
      );
      return c.json(view);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
