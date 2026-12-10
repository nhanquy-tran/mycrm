import { describe, expect, it } from "vitest";
import { entitlements, parsePlan } from "./index";

describe("plans entitlements", () => {
  it("PLN-01 free limits", () => {
    expect(entitlements("free")).toEqual({
      maxDoAndTellClasses: 1,
      allowDoSilently: false,
      weeklyMemoryReview: false,
      auditExport: false,
    });
  });

  it("PLN-02 pro limits", () => {
    expect(entitlements("pro")).toEqual({
      maxDoAndTellClasses: null,
      allowDoSilently: true,
      weeklyMemoryReview: true,
      auditExport: false,
    });
  });

  it("PLN-03 team limits", () => {
    expect(entitlements("team")).toEqual({ ...entitlements("pro"), auditExport: true });
    expect(entitlements("team").auditExport).toBe(true);
  });

  it("PLN-04 unknown values become free", () => {
    for (const v of ["gold", "PRO", "", null, undefined, 42]) expect(parsePlan(v)).toBe("free");
    expect(parsePlan("team")).toBe("team");
  });
});
