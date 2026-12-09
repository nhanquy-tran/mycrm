export const PRODUCT_NAME = "mycrm";

export type HealthStatus = { status: "ok" | "degraded"; checks: Record<string, "ok" | "fail"> };

export function overallStatus(checks: HealthStatus["checks"]): HealthStatus["status"] {
  return Object.values(checks).every((c) => c === "ok") ? "ok" : "degraded";
}
