import { describe, expect, it } from "vitest";
import { readTranscript } from "./index";

const json = (v: unknown) => ({ bytes: new TextEncoder().encode(JSON.stringify(v)) });

describe("meetings Fireflies reader", () => {
  it("MTG-03 Fireflies sentences become segments", () => {
    const r = readTranscript(
      json({
        sentences: [
          { speaker_name: "Ana", start_time: 1.5, text: "Hello" },
          { start_time: 4, text: "No name here" },
          { speaker_name: "Ben", start_time: 9, text: "Bye" },
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.format).toBe("fireflies");
      expect(r.segments.map((s) => s.speaker)).toEqual(["Ana", "Unknown", "Ben"]);
      expect(r.segments.map((s) => s.text)).toEqual(["Hello", "No name here", "Bye"]);
      expect(r.segments.map((s) => s.start_seconds)).toEqual([1, 4, 9]);
      expect(r.skipped).toBe(0);
    }
  });

  it("MTG-03 invalid Fireflies entries are skipped and counted", () => {
    const r = readTranscript(
      json({
        sentences: [
          { speaker_name: "Ana", start_time: 2, text: "Good" },
          { speaker_name: "Ana", start_time: "x", text: "Bad time" },
          { speaker_name: "Ana", start_time: 3, text: "" },
          "just a string",
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.segments).toHaveLength(1);
      expect(r.skipped).toBe(3);
    }
  });
});
