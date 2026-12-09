import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadWorkerConfig } from "./config";

describe("worker config", () => {
  it("CAP-29 a bad key stops the worker and missing Google credentials disable only the sync", () => {
    const base = { DATABASE_URL: "postgres://x/y" };
    const key = randomBytes(32).toString("base64");

    expect(() => loadWorkerConfig({ ...base })).toThrow(/TOKEN_ENCRYPTION_KEY/);
    expect(() => loadWorkerConfig({ ...base, TOKEN_ENCRYPTION_KEY: randomBytes(16).toString("base64") })).toThrow(
      /TOKEN_ENCRYPTION_KEY/,
    );

    const off = loadWorkerConfig({ ...base, TOKEN_ENCRYPTION_KEY: key, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" });
    expect(off.google).toBeNull();
    expect(off.databaseUrl).toBe("postgres://x/y");

    const on = loadWorkerConfig({ ...base, TOKEN_ENCRYPTION_KEY: key, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" });
    expect(on.google).toEqual({ clientId: "id", clientSecret: "secret" });
    expect(on.encryptionKey.equals(Buffer.from(key, "base64"))).toBe(true);
  });
});
