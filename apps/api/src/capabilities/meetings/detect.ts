import { stripBom } from "./bom";
import { GRANOLA_LINE } from "./granola";
import type { TranscriptFormat } from "./types";

export type Detected =
  | { format: "vtt" }
  | { format: "fireflies"; doc: { sentences: unknown[] } }
  | { format: "granola" };

export function detectFormat(text: string): Detected | null {
  const body = stripBom(text);
  const trimmed = body.trim();
  if (trimmed.startsWith("WEBVTT")) return { format: "vtt" };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        Array.isArray((parsed as { sentences?: unknown }).sentences)
      ) {
        return { format: "fireflies", doc: parsed as { sentences: unknown[] } };
      }
      return null;
    } catch {
      // not JSON: fall through to the text check
    }
  }
  if (body.split(/\r\n|\r|\n/).some((line) => GRANOLA_LINE.test(line.trim()))) {
    return { format: "granola" };
  }
  return null;
}

export type { TranscriptFormat };
