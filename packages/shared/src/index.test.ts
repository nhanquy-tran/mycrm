import { describe, expect, it } from "vitest";
import { overallStatus } from "./index";

describe("overallStatus", () => {
  it("is ok when every check passes", () => {
    expect(overallStatus({ db: "ok", queue: "ok" })).toBe("ok");
  });
  it("is degraded when any check fails", () => {
    expect(overallStatus({ db: "ok", queue: "fail" })).toBe("degraded");
  });
});
