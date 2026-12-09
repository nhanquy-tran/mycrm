import { stripBom } from "./bom";
import type { TranscriptSegment } from "./types";

export const GRANOLA_LINE = /^(?:\[(\d+(?::\d{2}){1,2})\]|(\d+:\d{2}:\d{2}))(?:\s+(.*))?$/;
const PREFIX = /^([^:\s][^:]{0,60}):\s+(.*)$/;

function toSeconds(stamp: string): number {
  return stamp.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

export function readGranola(text: string): { segments: TranscriptSegment[]; skipped: number } {
  const segments: TranscriptSegment[] = [];
  let skipped = 0;
  // the segment a following untimed line continues; "skipped" when the timed line was dropped
  let last: TranscriptSegment | "skipped" | null = null;
  let seenTimestamp = false;

  for (const raw of stripBom(text).split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (line === "") {
      last = null;
      continue;
    }
    const m = GRANOLA_LINE.exec(line);
    if (m) {
      seenTimestamp = true;
      const rest = (m[3] ?? "").trim();
      const prefix = PREFIX.exec(rest);
      const speaker = prefix ? (prefix[1] ?? "").trim() : "Unknown";
      const body = (prefix ? (prefix[2] ?? "") : rest).trim();
      if (!body) {
        skipped += 1;
        last = "skipped";
        continue;
      }
      const segment = { speaker, start_seconds: toSeconds(m[1] ?? m[2] ?? "0"), text: body };
      segments.push(segment);
      last = segment;
    } else if (last && last !== "skipped") {
      last.text = `${last.text} ${line}`;
    } else if (!seenTimestamp || last === "skipped") {
      skipped += 1;
    }
  }
  return { segments, skipped };
}
