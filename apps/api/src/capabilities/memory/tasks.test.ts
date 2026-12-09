import { getTask } from "@mycrm/ai";
import { describe, expect, it } from "vitest";
import "./index";

const fact = (over: Record<string, unknown> = {}) => ({ predicate: "title", object: "Buyer", quote: "the Buyer", confidence: 0.9, ...over });

describe("memory tasks", () => {
  it("MEM-10 the task has the declared tier, egress and output shape", () => {
    const task = getTask("memory.extract");
    expect(task).toBeDefined();
    expect(task?.tier).toBe("small");
    expect(task?.essential).toBe(false);
    expect(task?.autonomy).toBe("internal_write");
    expect(task?.egress.dataClasses).toEqual(expect.arrayContaining(["mail_metadata", "mail_body"]));
    expect(task?.egress.dataClasses).toHaveLength(2);
    expect(task?.egress.purpose.trim().length).toBeGreaterThan(0);

    expect(task?.output({ facts: [fact(), fact(), fact(), fact(), fact()] }).ok).toBe(true);
    expect(task?.output({ facts: [fact(), fact(), fact(), fact(), fact(), fact()] }).ok).toBe(false);
    expect(task?.output({ facts: [{ predicate: "title", object: "Buyer", confidence: 0.9 }] }).ok).toBe(false);

    expect(task?.input({ subject: "", snippet: "" }).ok).toBe(true);
    expect(task?.input({ subject: null, snippet: "" }).ok).toBe(false);
  });
});
