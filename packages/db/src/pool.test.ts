import { describe, expect, it } from "vitest";
import { createPool } from "./index";

describe("createPool", () => {
  it("survives an idle connection the server terminates", async () => {
    const pool = createPool("postgres://u:p@127.0.0.1:1/none");
    expect(pool.listenerCount("error")).toBeGreaterThan(0);
    const killed = Object.assign(new Error("terminating connection due to administrator command"), { code: "57P01" });
    expect(() => pool.emit("error", killed)).not.toThrow();
    await pool.end();
  });
});
