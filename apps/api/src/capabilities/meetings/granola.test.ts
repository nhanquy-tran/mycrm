import { describe, expect, it } from "vitest";
import { readTranscript } from "./index";

const enc = (s: string) => ({ bytes: new TextEncoder().encode(s) });

describe("meetings Granola reader", () => {
  it("MTG-04 timestamped lines and continuations", () => {
    const text = "[00:00:03] Ana: Hello\nand welcome\n[01:02] Ben: Thanks\n";
    const r = readTranscript(enc(text));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.format).toBe("granola");
      // [01:02] = 1 * 60 + 2 = 62
      expect(r.segments).toEqual([
        { speaker: "Ana", start_seconds: 3, text: "Hello and welcome" },
        { speaker: "Ben", start_seconds: 62, text: "Thanks" },
      ]);
      expect(r.skipped).toBe(0);
    }
  });

  it("MTG-04 a stray line before the first timestamp is skipped and counted", () => {
    const r = readTranscript(enc("# Weekly sync\n[00:00:03] Ana: Hello\n"));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.segments).toHaveLength(1);
      expect(r.skipped).toBe(1);
    }
  });
});
