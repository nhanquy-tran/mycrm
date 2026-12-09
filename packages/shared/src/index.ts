export const PRODUCT_NAME = "mycrm";

export type HealthStatus = { status: "ok" | "degraded"; checks: Record<string, "ok" | "fail"> };

export function overallStatus(checks: HealthStatus["checks"]): HealthStatus["status"] {
  return Object.values(checks).every((c) => c === "ok") ? "ok" : "degraded";
}

export type WorkspaceRole = "admin" | "member" | "viewer";

export type MeResponse = {
  user: { id: string; email: string; displayName: string | null };
  workspace: { id: string; name: string };
  role: WorkspaceRole;
};
