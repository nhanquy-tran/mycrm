import type { MiddlewareHandler } from "hono";
import type pg from "pg";
import type { WorkspaceRole } from "@mycrm/shared";
import { requireSession, type SessionConfig } from "./session";

const ORDER: Record<WorkspaceRole, number> = { viewer: 1, member: 2, admin: 3 };

export const PUBLIC_ROUTES: readonly string[] = [
  "GET /healthz",
  "GET /readyz",
  "GET /auth/google/start",
  "GET /auth/google/callback",
  "POST /auth/sign-out",
  "POST /mcp",
  "GET /mcp",
];

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function roleAllows(role: string, minimum: WorkspaceRole): boolean {
  if (!Object.hasOwn(ORDER, role)) return false;
  return ORDER[role as WorkspaceRole] >= ORDER[minimum];
}

export function methodDefault(method: string): WorkspaceRole {
  return READ_METHODS.has(method.toUpperCase()) ? "viewer" : "member";
}

type RoleMiddleware = MiddlewareHandler & { requiredRole: WorkspaceRole };

export function requireRole(role: WorkspaceRole): MiddlewareHandler {
  const mw: RoleMiddleware = Object.assign(
    (async (c, next) => {
      const session = c.get("session") as { role: string } | undefined;
      if (!session || !roleAllows(session.role, role)) return c.json({ error: "forbidden" }, 403);
      await next();
      return undefined;
    }) as MiddlewareHandler,
    { requiredRole: role },
  );
  return mw;
}

export function sessionAndRole(pool: pg.Pool, config: SessionConfig): MiddlewareHandler {
  const session = requireSession(pool, config);
  return async (c, next) => {
    if (PUBLIC_ROUTES.includes(`${c.req.method} ${c.req.path}`)) return next();
    // the v1 router authenticates bearer agent tokens itself and never reads the session cookie
    if (c.req.path === "/api/v1" || c.req.path.startsWith("/api/v1/")) return next();
    return session(c, async () => {
      const s = c.get("session") as { role: string };
      if (!roleAllows(s.role, methodDefault(c.req.method))) {
        c.res = c.json({ error: "forbidden" }, 403);
        return;
      }
      await next();
    });
  };
}

export function assertRoleDeclarations(app: { routes: readonly { method: string; path: string; handler: unknown }[] }): void {
  for (const r of app.routes) {
    const declared = (r.handler as Partial<RoleMiddleware>).requiredRole;
    if (!declared) continue;
    const floor = methodDefault(r.method);
    if (ORDER[declared] < ORDER[floor]) {
      throw new Error(`requireRole('${declared}') is below the ${r.method} default on ${r.method} ${r.path}`);
    }
  }
}
