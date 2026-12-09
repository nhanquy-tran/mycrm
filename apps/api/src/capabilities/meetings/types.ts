export type TranscriptSegment = {
  speaker: string;
  start_seconds: number;
  text: string;
};

export type TranscriptFormat = "vtt" | "fireflies" | "granola";

export type TranscriptResult =
  | { ok: true; format: TranscriptFormat; segments: TranscriptSegment[]; skipped: number }
  | { ok: false; error: "unsupported_format" | "file_too_large" | "empty" };
