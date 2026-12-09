import { describe, expect, it } from "vitest";
import { buildMapping } from "./mapping";
import { hubspotTemplate } from "./templates";

describe("column mapping", () => {
  it("IMP-08 an unmapped column is listed, an override adds a custom field", () => {
    const header = ["First Name", "Email", "Favourite Colour", "Referral Code"];
    const result = buildMapping(header, { template: hubspotTemplate("contacts"), overrides: { 2: "custom.favourite_colour" } });
    expect(result).toMatchObject({
      ok: true,
      mapping: { object: "contacts", columns: { 0: "first_name", 1: "email", 2: "custom.favourite_colour" }, unknownColumns: [3] },
    });
    if (result.ok) {
      expect(Object.keys(result.mapping.columns)).not.toContain("3");
      expect(Object.values(result.mapping.columns)).not.toContain("referral_code");
    }
  });

  it("IMP-09 each invalid mapping has its code", () => {
    const header = ["A", "B", "C"];
    const run = (overrides: Record<number, string>): unknown => buildMapping(header, { object: "contacts", overrides });
    expect(run({ 0: "email", 1: "email" })).toEqual({ ok: false, code: "duplicate_target" });
    expect(run({ 0: "first_name", 7: "email" })).toEqual({ ok: false, code: "unknown_column" });
    expect(run({ 0: "first_name", 2: "amount" })).toEqual({ ok: false, code: "invalid_target" });
    expect(run({ 0: "first_name", 2: "custom.Bad Key" })).toEqual({ ok: false, code: "invalid_target" });
    expect(run({ 0: "email", 1: "phone" })).toEqual({ ok: false, code: "missing_required_mapping" });
  });
});
