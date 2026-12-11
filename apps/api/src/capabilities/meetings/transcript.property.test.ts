import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readFireflies } from "./fireflies";
import { GRANOLA_LINE } from "./granola";
import { readTranscript } from "./read";
import type { TranscriptSegment } from "./types";

// Fixed seed so CI is deterministic; fast-check prints the seed and path of any counterexample.
const runs = (numRuns: number) => ({ seed: 20261210, numRuns });
const bytes = (text: string) => ({ bytes: new TextEncoder().encode(text) });

const nameChars = fc.constantFrom("A", "n", "a", "B", "é", " ", "-", ".", "'", "李");
const speaker = fc
  .string({ unit: nameChars, minLength: 1, maxLength: 20 })
  .map((s) => s.trim())
  .filter((s) => s !== "");
const textChars = fc.constantFrom("h", "i", " ", ",", ".", "?", ":", "1", "é", "😀", "<", ">", "-", "[", "]", "{");
const words = fc
  .string({ unit: textChars, minLength: 1, maxLength: 40 })
  .map((s) => s.trim())
  .filter((s) => s !== "" && !s.includes("</v>"));
const eol = fc.constantFrom("\n", "\r\n", "\r");

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = fc.record({ h: fc.integer({ min: 0, max: 99 }), m: fc.integer({ min: 0, max: 59 }), s: fc.integer({ min: 0, max: 59 }) });
type Stamp = { h: number; m: number; s: number };
const seconds = (t: Stamp) => t.h * 3600 + t.m * 60 + t.s;

type Cue = { stamp: Stamp; style: "voice" | "voice-closed" | "prefix" | "none"; speaker: string; text: string; id: string | null; omitHours: boolean };
const cue: fc.Arbitrary<Cue> = fc.record({
  stamp,
  style: fc.constantFrom<Cue["style"]>("voice", "voice-closed", "prefix", "none"),
  speaker,
  text: words,
  id: fc.option(fc.constantFrom("1", "cue-7", "a1b2"), { nil: null }),
  omitHours: fc.boolean(),
});

function vttCue(c: Cue, newline: string): string {
  const time = (c.omitHours && c.stamp.h === 0 ? "" : `${pad(c.stamp.h)}:`) + `${pad(c.stamp.m)}:${pad(c.stamp.s)}.250`;
  const body =
    c.style === "voice" ? `<v ${c.speaker}>${c.text}` : c.style === "voice-closed" ? `<v ${c.speaker}>${c.text}</v>` : c.style === "prefix" ? `${c.speaker}: ${c.text}` : c.text;
  return [...(c.id ? [c.id] : []), `${time} --> 99:59:59.000`, body].join(newline);
}

function expectedVtt(c: Cue): TranscriptSegment {
  return { speaker: c.style === "none" ? "Unknown" : c.speaker, start_seconds: seconds(c.stamp), text: c.text };
}

// a speakerless cue must not look like a "Name: " prefix or a <v> tag
const plainCue = cue.filter((c) => c.style !== "none" || (!/^[^:\s<][^:]{0,60}:\s/.test(c.text) && !c.text.startsWith("<v")));

describe("transcript reader properties", () => {
  it("MTG-05 any bytes answer a result and never throw", () => {
    const input = fc.oneof(
      fc.uint8Array({ maxLength: 300 }),
      fc.string({ unit: "binary", maxLength: 300 }).map((s) => new TextEncoder().encode(s)),
      fc.json().map((s) => new TextEncoder().encode(s)),
      fc.string({ unit: fc.constantFrom("WEBVTT", "\n", "-->", "00:01.000", "[00:01]", "Ana: ", "{", "}", "\"sentences\":[", "x", " "), maxLength: 30 }).map((s) => new TextEncoder().encode(s)),
    );
    fc.assert(
      fc.property(input, (b) => {
        const result = readTranscript({ bytes: b });
        if (result.ok) {
          expect(result.segments.length).toBeGreaterThan(0);
          expect(result.skipped).toBeGreaterThanOrEqual(0);
          for (const s of result.segments) {
            expect(Number.isInteger(s.start_seconds) && s.start_seconds >= 0).toBe(true);
            expect(s.speaker).not.toBe("");
            expect(s.text).toBe(s.text.trim());
            expect(s.text).not.toBe("");
          }
        } else {
          expect(["unsupported_format", "file_too_large", "empty"]).toContain(result.error);
        }
      }),
      runs(500),
    );
  });

  it("MTG-01 Meet and Teams style VTT cues read back as the same segments in order", () => {
    fc.assert(
      fc.property(fc.array(plainCue, { minLength: 1, maxLength: 8 }), eol, fc.boolean(), (cues, newline, bom) => {
        const text = (bom ? "﻿" : "") + ["WEBVTT", ...cues.map((c) => vttCue(c, newline))].join(newline + newline) + newline;
        const result = readTranscript(bytes(text));
        expect(result).toEqual({ ok: true, format: "vtt", segments: cues.map(expectedVtt), skipped: 0 });
      }),
      runs(300),
    );
  });

  it("MTG-02 bad cues are counted and NOTE blocks ignored, whatever their order", () => {
    const block = fc.oneof(
      plainCue.map((c) => ({ kind: "good" as const, c })),
      words.map((t) => ({ kind: "bad" as const, text: `garbage\n${t}` })),
      words.map((t) => ({ kind: "note" as const, text: `NOTE ${t}` })),
    );
    fc.assert(
      fc.property(fc.array(block, { minLength: 1, maxLength: 10 }), (blocks) => {
        const text = ["WEBVTT", ...blocks.map((b) => (b.kind === "good" ? vttCue(b.c, "\n") : b.text))].join("\n\n");
        const good = blocks.flatMap((b) => (b.kind === "good" ? [expectedVtt(b.c)] : []));
        const bad = blocks.filter((b) => b.kind === "bad").length;
        const result = readTranscript(bytes(text));
        if (good.length === 0) expect(result).toEqual({ ok: false, error: "empty" });
        else expect(result).toEqual({ ok: true, format: "vtt", segments: good, skipped: bad });
      }),
      runs(300),
    );
  });

  it("MTG-03 every Fireflies entry becomes a segment or is counted as skipped", () => {
    const sentence = fc.oneof(
      fc.record({ speaker_name: fc.option(speaker, { nil: undefined }), start_time: fc.double({ min: 0, max: 1e6, noNaN: true }), text: words }),
      fc.anything(),
    );
    fc.assert(
      fc.property(fc.array(sentence, { maxLength: 12 }), (sentences) => {
        const doc: { sentences: unknown[] } = JSON.parse(JSON.stringify({ sentences }));
        const { segments, skipped } = readFireflies(doc);
        expect(segments.length + skipped).toBe(doc.sentences.length);
        const valid = doc.sentences.filter((e): e is Record<string, unknown> => {
          if (typeof e !== "object" || e === null || Array.isArray(e)) return false;
          const r = e as Record<string, unknown>;
          return typeof r.start_time === "number" && r.start_time >= 0 && typeof r.text === "string" && r.text.trim() !== "";
        });
        expect(segments).toEqual(
          valid.map((e) => ({
            speaker: (typeof e.speaker_name === "string" ? e.speaker_name.trim() : "") || "Unknown",
            start_seconds: Math.floor(e.start_time as number),
            text: (e.text as string).trim(),
          })),
        );
        const result = readTranscript(bytes(JSON.stringify({ sentences })));
        if (segments.length === 0) expect(result).toEqual({ ok: false, error: "empty" });
        else expect(result).toEqual({ ok: true, format: "fireflies", segments, skipped });
      }),
      runs(300),
    );
  });

  it("MTG-04 Granola timed lines with continuations read back as the same segments", () => {
    const continuation = words.filter((w) => !GRANOLA_LINE.test(w));
    const line = fc.record({ stamp, brackets: fc.boolean(), short: fc.boolean(), speaker, text: words, more: fc.array(continuation, { maxLength: 2 }) });
    fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 8 }), eol, (lines, newline) => {
        const parts = lines.map((l) => {
          const short = l.short && l.brackets && l.stamp.h === 0;
          const time = short ? `${pad(l.stamp.m)}:${pad(l.stamp.s)}` : `${pad(l.stamp.h)}:${pad(l.stamp.m)}:${pad(l.stamp.s)}`;
          return [`${l.brackets ? `[${time}]` : time} ${l.speaker}: ${l.text}`, ...l.more].join(newline);
        });
        const result = readTranscript(bytes(parts.join(newline)));
        const segments = lines.map((l) => ({ speaker: l.speaker, start_seconds: seconds(l.stamp), text: [l.text, ...l.more].join(" ") }));
        expect(result).toEqual({ ok: true, format: "granola", segments, skipped: 0 });
      }),
      runs(300),
    );
  });

  it("MTG-06 the 5 MB limit holds at any size around it", () => {
    const limit = 5 * 1024 * 1024;
    fc.assert(
      fc.property(fc.integer({ min: -2, max: 2 }), (delta) => {
        const head = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nAna: hi\n\nNOTE ";
        const text = head + "x".repeat(limit - head.length + delta);
        const result = readTranscript(bytes(text));
        if (delta > 0) expect(result).toEqual({ ok: false, error: "file_too_large" });
        else expect(result.ok).toBe(true);
      }),
      runs(5),
    );
  }, 60_000);
});
