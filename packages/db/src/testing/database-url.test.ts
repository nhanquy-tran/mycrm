import { describe, expect, it } from "vitest";
import { requireDatabaseUrl } from "./database-url";

describe("isolation suite database url", () => {
  it("WSP-67 missing database in CI fails the suite", () => {
    expect(() => requireDatabaseUrl({ CI: "true" })).toThrow("DATABASE_URL is required in CI");
    // locally (no CI) a missing url means skip: undefined, no throw
    expect(requireDatabaseUrl({})).toBeUndefined();
    expect(requireDatabaseUrl({ CI: "true", DATABASE_URL: "postgres://x/y" })).toBe("postgres://x/y");
  });
});
