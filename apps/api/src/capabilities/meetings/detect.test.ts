import { describe, expect, it } from "vitest";
import { readTranscript } from "./index";

const enc = (s: string) => ({ bytes: new TextEncoder().encode(s) });

describe("meetings format detection", () => {
  it("MTG-05 docx, other JSON and prose are unsupported", () => {
    const zip = {
      bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0xff, 0xfe, 0x00, 0x80]),
    };
    const inputs = [zip, enc('{"a":1}'), enc("This is just prose about a meeting with no times.")];
    for (const input of inputs) {
      let result: ReturnType<typeof readTranscript> | undefined;
      expect(() => {
        result = readTranscript(input);
      }).not.toThrow();
      expect(result).toEqual({ ok: false, error: "unsupported_format" });
    }
  });
});
