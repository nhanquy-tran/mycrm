import { describe, expect, it } from "vitest";
import { after } from "./hubspot-sync";

describe("hubspot cursor order", () => {
  it("IMP-68 ids that share a modified time are ordered numerically across a digit boundary", () => {
    expect(after({ ms: 5, id: "100" }, { ms: 5, id: "99" })).toBe(true);
    expect(after({ ms: 5, id: "99" }, { ms: 5, id: "100" })).toBe(false);
    expect(after({ ms: 5, id: "100" }, null)).toBe(true);
    expect(after({ ms: 6, id: "1" }, { ms: 5, id: "100" })).toBe(true);
  });
});
