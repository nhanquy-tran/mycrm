import type { MiddlewareHandler } from "hono";
import type { WorkspaceRole } from "@mycrm/shared";

export const PUBLIC_ROUTES: readonly string[] = [];

export type RoleCheck = (role: string, minimum: WorkspaceRole) => boolean;

export const roleAllows: RoleCheck = () => {
  throw new Error("not implemented");
};

export const requireRole: (role: WorkspaceRole) => MiddlewareHandler = () => {
  throw new Error("not implemented");
};
