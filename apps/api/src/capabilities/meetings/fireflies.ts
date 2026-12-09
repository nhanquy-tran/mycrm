import type { TranscriptSegment } from "./types";

export function readFireflies(doc: { sentences: unknown[] }): {
  segments: TranscriptSegment[];
  skipped: number;
} {
  const segments: TranscriptSegment[] = [];
  let skipped = 0;
  for (const entry of doc.sentences) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      skipped += 1;
      continue;
    }
    const e = entry as Record<string, unknown>;
    const start = e.start_time;
    const text = typeof e.text === "string" ? e.text.trim() : "";
    if (typeof start !== "number" || !Number.isFinite(start) || start < 0 || !text) {
      skipped += 1;
      continue;
    }
    const name = typeof e.speaker_name === "string" ? e.speaker_name.trim() : "";
    segments.push({ speaker: name || "Unknown", start_seconds: Math.floor(start), text });
  }
  return { segments, skipped };
}
