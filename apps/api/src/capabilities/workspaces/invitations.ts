import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import type pg from "pg";
import type { Actor, InvitationView, WorkspaceRole } from "@mycrm/shared";
import { withWorkspace } from "./context";
import { requireRole } from "./roles";
import { hashInviteToken, type SessionConfig, type SessionContext } from "./session";

type Env = { Variables: { session: SessionContext } };

const ROLES: readonly string[] = ["admin", "member", "viewer"] satisfies WorkspaceRole[];
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const actor = (userId: string): Actor => ({ kind: "person", id: userId });

export function parseInvite(value: string): { workspaceId: string; token: string } | null {
  const dot = value.indexOf(".");
  if (dot < 0) return null;
  const workspaceId = value.slice(0, dot);
  const token = value.slice(dot + 1);
  if (!UUID.test(workspaceId) || !TOKEN.test(token)) return null;
  return { workspaceId, token };
}

export function invitationRoutes(pool: pg.Pool, config: SessionConfig, publicUrl: string): Hono<Env> {
  const app = new Hono<Env>();
  const base = publicUrl.replace(/\/+$/, "");

  app.post("/invitations", requireRole("admin"), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { email?: unknown; role?: unknown } | null;
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const role = body?.role;
    if (!EMAIL.test(email) || typeof role !== "string" || !ROLES.includes(role)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const s = c.get("session");
    const token = randomBytes(32).toString("base64url");
    try {
      const row = await withWorkspace(pool, s.workspaceId, async (client) => {
        await client.query(
          "update invitations set revoked_at = now() where workspace_id = $1 and email = $2 and accepted_at is null and revoked_at is null",
          [s.workspaceId, email],
        );
        const r = await client.query(
          `insert into invitations (workspace_id, email, role, token_hash, invited_by)
           values ($1, $2, $3, $4, $5) returning id, expires_at`,
          [s.workspaceId, email, role, hashInviteToken(token, config.secret), s.userId],
        );
        return r.rows[0] as { id: string; expires_at: Date };
      }, actor(s.userId));
      return c.json(
        {
          id: row.id,
          email,
          role,
          expiresAt: row.expires_at.toISOString(),
          link: `${base}/invite/${s.workspaceId}/${token}`,
        },
        201,
      );
    } catch (err) {
      if ((err as { code?: string }).code === "23505") return c.json({ error: "conflict" }, 409);
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.get("/invitations", requireRole("admin"), async (c) => {
    const s = c.get("session");
    try {
      const rows = await withWorkspace(pool, s.workspaceId, async (client) => {
        const r = await client.query(
          `select id, email, role, created_at, expires_at from invitations
           where accepted_at is null and revoked_at is null
           order by created_at desc limit 200`,
        );
        return r.rows as { id: string; email: string; role: WorkspaceRole; created_at: Date; expires_at: Date }[];
      });
      const views: InvitationView[] = rows.map((r) => ({
        id: r.id,
        email: r.email,
        role: r.role,
        createdAt: r.created_at.toISOString(),
        expiresAt: r.expires_at.toISOString(),
      }));
      return c.json(views);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.delete("/invitations/:id", requireRole("admin"), async (c) => {
    const s = c.get("session");
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    try {
      const count = await withWorkspace(pool, s.workspaceId, async (client) => {
        const r = await client.query(
          "update invitations set revoked_at = now() where id = $1 and accepted_at is null and revoked_at is null",
          [id],
        );
        return r.rowCount ?? 0;
      }, actor(s.userId));
      if (count === 0) return c.json({ error: "not_found" }, 404);
      return c.body(null, 204);
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
