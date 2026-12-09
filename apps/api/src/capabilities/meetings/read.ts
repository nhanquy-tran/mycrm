import { stripBom } from "./bom";
import { detectFormat } from "./detect";
import { readFireflies } from "./fireflies";
import { readGranola } from "./granola";
import type { TranscriptResult } from "./types";
import { readVtt } from "./vtt";

const MAX_BYTES = 5 * 1024 * 1024;

export function readTranscript(input: { bytes: Uint8Array }): TranscriptResult {
  if (input.bytes.byteLength > MAX_BYTES) return { ok: false, error: "file_too_large" };
  const text = new TextDecoder("utf-8").decode(input.bytes);
  if (stripBom(text).trim() === "") return { ok: false, error: "empty" };

  const detected = detectFormat(text);
  if (!detected) return { ok: false, error: "unsupported_format" };

  const { segments, skipped } =
    detected.format === "vtt"
      ? readVtt(text)
      : detected.format === "fireflies"
        ? readFireflies(detected.doc)
        : readGranola(text);
  if (segments.length === 0) return { ok: false, error: "empty" };
  return { ok: true, format: detected.format, segments, skipped };
}
