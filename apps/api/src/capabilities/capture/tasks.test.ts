import { getTask } from "@mycrm/ai";
import { describe, expect, it } from "vitest";
import "./index";

describe("capture tasks", () => {
  it("CAP-03 the tasks accept allow and hold and reject any other verdict", () => {
    for (const name of ["check-sender", "check-thread"]) {
      const task = getTask(name);
      expect(task, name).toBeDefined();
      expect(task?.tier).toBe("small");
      expect(task?.essential).toBe(false);
      expect(task?.autonomy).toBe("read");
      expect(task?.output({ verdict: "allow" }).ok).toBe(true);
      expect(task?.output({ verdict: "hold" }).ok).toBe(true);
      expect(task?.output({ verdict: "maybe" }).ok).toBe(false);
    }
    // empty strings are valid thread input (CAP-09); non-strings are not
    const thread = getTask("check-thread");
    expect(thread?.input({ subject: "", snippet: "" }).ok).toBe(true);
    expect(thread?.input({ subject: null, snippet: "" }).ok).toBe(false);
  });
});
