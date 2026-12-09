import { describe, expect, it } from "vitest";
import { newState, v1App } from "./v1-kit.test";

const OPENAPI_PATH = "/api/v1/openapi.json";
const METHODS = ["get", "post", "put", "patch", "delete"];

describe("REST API v1 contract", () => {
  it("AGT-20 the contract matches the mounted routes", async () => {
    const { app, send } = v1App(newState());
    const res = await send("GET", OPENAPI_PATH);
    expect(res.status).toBe(200);
    const doc = (await res.json()) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
      components?: { securitySchemes?: Record<string, { type?: string; scheme?: string }> };
    };
    expect(doc.openapi.startsWith("3.1")).toBe(true);
    const schemes = Object.values(doc.components?.securitySchemes ?? {});
    expect(schemes.some((s) => s.type === "http" && s.scheme === "bearer")).toBe(true);

    const documented = Object.entries(doc.paths)
      .flatMap(([path, ops]) =>
        Object.keys(ops)
          .filter((m) => METHODS.includes(m))
          .map((m) => `${m.toUpperCase()} ${path}`),
      )
      .filter((r) => !r.endsWith(` ${OPENAPI_PATH}`))
      .sort();
    // hono writes path parameters as :id, OpenAPI as {id}
    const mounted = app.routes
      .filter((r) => r.method !== "ALL" && r.path.startsWith("/api/v1") && r.path !== OPENAPI_PATH)
      .map((r) => `${r.method} ${r.path.replace(/:([A-Za-z]+)/g, "{$1}")}`)
      .sort();
    expect(mounted.length).toBeGreaterThan(0);
    expect(documented).toEqual([...new Set(mounted)]);
    expect(documented).toEqual(
      ["GET /api/v1/contacts", "GET /api/v1/contacts/{id}", "GET /api/v1/proposals", "POST /api/v1/contacts"].sort(),
    );
  });
});
