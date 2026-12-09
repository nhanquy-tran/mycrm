import { Hono } from "hono";
import { listEgress } from "@mycrm/ai";
import type { AppEnv } from "../../app";
import { requireRole } from "../workspaces";
import type { AiEgressDeps } from "./index";

const isDate = (s: string) => !Number.isNaN(Date.parse(s));

export function aiEgressRoutes(deps: AiEgressDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/ai/egress", requireRole("admin"), async (c) => {
    const { from, to, task, limit, before } = c.req.query();
    const limitNum = limit === undefined ? undefined : Number(limit);
    if ((from && !isDate(from)) || (to && !isDate(to)) || (limitNum !== undefined && !Number.isFinite(limitNum))) {
      return c.json({ error: "invalid_request" }, 400);
    }
    try {
      return c.json(
        await listEgress(deps, c.get("session").workspaceId, {
          from: from || undefined,
          to: to || undefined,
          task: task || undefined,
          limit: limitNum,
          before: before || undefined,
        }),
      );
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
