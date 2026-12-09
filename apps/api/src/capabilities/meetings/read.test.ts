import { describe, expect, it } from "vitest";
import { readTranscript } from "./index";

const LIMIT = 5 * 1024 * 1024;

function paddedVtt(size: number): Uint8Array {
  const head = new TextEncoder().encode("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Ana>Hello\n");
  const bytes = new Uint8Array(size).fill(0x20);
  bytes.set(head, 0);
  return bytes;
}

describe("meetings read limits and empty input", () => {
  it("MTG-06 one byte over the limit is refused", () => {
    expect(readTranscript({ bytes: paddedVtt(LIMIT + 1) })).toEqual({
      ok: false,
      error: "file_too_large",
    });
    const exact = readTranscript({ bytes: paddedVtt(LIMIT) });
    expect(exact.ok).toBe(true);
  });

  it("MTG-07 a VTT header with no cues is empty", () => {
    const enc = (s: string) => ({ bytes: new TextEncoder().encode(s) });
    expect(readTranscript(enc("WEBVTT\n\n\n\n"))).toEqual({ ok: false, error: "empty" });
    expect(readTranscript(enc("  \n\t \n"))).toEqual({ ok: false, error: "empty" });
  });
});
