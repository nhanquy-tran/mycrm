import { describe, expect, it } from "vitest";
import { colleagueGuard } from "./index";

describe("colleague guard", () => {
  it("ENT-20 two contacts at one domain with different addresses are blocked", () => {
    const colleagues = { blocked: true, reason: "colleagues" };
    expect(colleagueGuard(["Ana@Acme.com"], ["bob@acme.com ", "bob@home.net"])).toEqual(colleagues);
    expect(colleagueGuard(["a@gmail.com"], ["b@gmail.com"])).toEqual(colleagues);
  });

  it("ENT-20 a shared address, no shared domain or an empty list is not blocked", () => {
    const open = { blocked: false };
    expect(colleagueGuard(["ana@acme.com"], ["ana@acme.com", "ana@home.net"])).toEqual(open);
    expect(colleagueGuard(["a@acme.com"], ["b@other.org"])).toEqual(open);
    expect(colleagueGuard(["a@acme.com"], [])).toEqual(open);
  });

  it("ENT-21 a malformed address blocks and does not throw", () => {
    const invalid = { blocked: true, reason: "invalid_address" };
    expect(colleagueGuard(["ana@acme.com"], ["not-an-address"])).toEqual(invalid);
    expect(colleagueGuard(["a@@b.com"], ["x@y.com"])).toEqual(invalid);
    expect(colleagueGuard(["@acme.com"], ["x@y.com"])).toEqual(invalid);
    expect(colleagueGuard(["ana@"], ["x@y.com"])).toEqual(invalid);
  });
});
