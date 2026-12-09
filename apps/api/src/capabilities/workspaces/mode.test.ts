import { describe, expect, it } from "vitest";
import { readMode } from "./index";

describe("workspaces server mode", () => {
  it("WSP-70 unset mode is multi", () => {
    expect(readMode({})).toBe("multi");
    expect(readMode({ MYCRM_MODE: undefined })).toBe("multi");
    expect(readMode({ MYCRM_MODE: "single" })).toBe("single");
    expect(readMode({ MYCRM_MODE: "multi" })).toBe("multi");
  });

  it("WSP-70 an unknown mode stops start-up", () => {
    expect(() => readMode({ MYCRM_MODE: "solo" })).toThrow("MYCRM_MODE must be single or multi");
    expect(() => readMode({ MYCRM_MODE: "SINGLE" })).toThrow("MYCRM_MODE must be single or multi");
  });
});
