import { Hono } from "hono";
import type pg from "pg";
import {
  ACTION_CLASSES,
  AUTONOMY_LEVELS,
  DEFAULT_AUTONOMY,
  PLAN_MAX_EXTERNAL_SEND,
  type ActionClass,
  type AutonomyLevel,
  type AutonomySettingView,
} from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { entitlements, getWorkspacePlan } from "../plans";
import { requireRole, withWorkspace } from "../workspaces";
import { maxLevelFor } from "./plan-cap";
import { inboxRoutes } from "./inbox-routes";

const view = (actionClass: ActionClass, stored: AutonomyLevel | undefined): AutonomySettingView => ({
  actionClass,
  level: stored ?? DEFAULT_AUTONOMY[actionClass],
  source: stored ? "set" : "default",
});

export function decisionsRoutes(pool: pg.Pool): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/settings/autonomy", requireRole("viewer"), async (c) => {
    const session = c.get("session");
    try {
      const rows = await withWorkspace(
        pool,
        session.workspaceId,
        async (client) =>
          (
            await client.query<{ action_class: ActionClass; level: AutonomyLevel }>(
              "select action_class, level from autonomy_settings",
            )
          ).rows,
        { kind: "person", id: session.userId },
      );
      const stored = new Map(rows.map((r) => [r.action_class, r.level]));
      return c.json({ settings: ACTION_CLASSES.map((k) => view(k, stored.get(k))) });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.put("/settings/autonomy", requireRole("admin"), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { actionClass?: unknown; level?: unknown } | null;
    const actionClass = ACTION_CLASSES.find((k) => k === body?.actionClass);
    const level = AUTONOMY_LEVELS.find((l) => l === body?.level);
    if (!actionClass || !level) return c.json({ error: "invalid_request" }, 400);
    if (actionClass === "external_send" && level !== "off" && level !== PLAN_MAX_EXTERNAL_SEND) {
      return c.json({ error: "exceeds_plan" }, 400);
    }
    const session = c.get("session");
    if (level === "do_silently") {
      try {
        const plan = await getWorkspacePlan(pool, session.workspaceId);
        if (maxLevelFor(entitlements(plan)) !== "do_silently") return c.json({ error: "plan_limit" }, 403);
      } catch {
        return c.json({ error: "unavailable" }, 503);
      }
    }
    try {
      await withWorkspace(
        pool,
        session.workspaceId,
        (client) =>
          client.query(
            `insert into autonomy_settings (workspace_id, action_class, level, updated_by) values ($1, $2, $3, $4)
             on conflict (workspace_id, action_class)
             do update set level = excluded.level, updated_by = excluded.updated_by, updated_at = now()`,
            [session.workspaceId, actionClass, level, session.userId],
          ),
        { kind: "person", id: session.userId },
      );
      return c.json(view(actionClass, level));
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.route("/", inboxRoutes(pool));

  return app;
}
