import { describe, expect, it } from "vitest";
import { scoreFacts } from "./score";

describe("scoreFacts", () => {
  it("SAF-21 matching, extras and misses are counted", () => {
    const expected = [
      { predicate: "role", object: "cfo" },
      { predicate: "city", object: "lyon" },
    ];
    const predicted = [
      { predicate: " Role ", object: " CFO " },
      { predicate: "city", object: "paris" },
      { predicate: "role", object: "cfo" },
    ];
    // tp 1 (the duplicate role=cfo cannot match twice); precision 1/3; recall 1/2
    const s = scoreFacts(expected, predicted);
    expect(s.truePositives).toBe(1);
    expect(s.precision).toBeCloseTo(1 / 3, 10);
    expect(s.recall).toBeCloseTo(1 / 2, 10);

    const none = scoreFacts([], []);
    expect(none.precision).toBe(1);
    expect(none.recall).toBe(1);
  });
});
