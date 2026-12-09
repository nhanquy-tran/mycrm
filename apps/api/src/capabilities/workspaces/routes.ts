import { Hono } from "hono";
import type pg from "pg";
import type { MeResponse } from "@mycrm/shared";
import { withWorkspace } from "./context";
import {
  clearedCookie,
  lookupSession,
  requireSession,
  tokenFromRequest,
  type SessionConfig,
  type SessionContext,
} from "./session";

type Env = { Variables: { session: SessionContext } };

export function workspaceRoutes(pool: pg.Pool, config: SessionConfig): Hono<Env> {
  const app = new Hono<Env>();

  app.get("/me", requireSession(pool, config), async (c) => {
    const s = c.get("session");
    try {
      const me = await withWorkspace(pool, s.workspaceId, async (client) => {
        const r = await client.query(
          `select u.id as user_id, u.email, u.display_name, w.id as workspace_id, w.name
           from users u, workspaces w where u.id = $1 and w.id = $2`,
          [s.userId, s.workspaceId],
        );
        const row = r.rows[0];
        if (!row) return null;
        const body: MeResponse = {
          user: { id: row.user_id, email: row.email, displayName: row.display_name },
          workspace: { id: row.workspace_id, name: row.name },
          role: s.role,
        };
        return body;
      });
      if (!me) return c.json({ error: "unauthenticated" }, 401);
      return c.json(me);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.post("/auth/sign-out", async (c) => {
    c.header("Set-Cookie", clearedCookie(config));
    const token = tokenFromRequest(c.req.header("cookie"), config);
    if (!token) return c.body(null, 204);
    try {
      const found = await lookupSession(pool, token, config);
      if (found) {
        await withWorkspace(pool, found.workspaceId, (client) =>
          client.query("update sessions set revoked_at = now() where id = $1", [found.sessionId]),
        );
      }
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
    return c.body(null, 204);
  });

  return app;
}
