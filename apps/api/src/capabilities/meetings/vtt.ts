import { stripBom } from "./bom";
import type { TranscriptSegment } from "./types";

const TIMING = /^(?:(\d+):)?(\d{2}):(\d{2})\.\d{3}\s+-->\s+\S/;
const VOICE = /^<v\s+([^>]+)>(.*)$/;
const PREFIX = /^([^:\s<][^:]{0,60}):\s+(.*)$/;

function splitSpeaker(line: string): { speaker: string; text: string } {
  const voice = VOICE.exec(line);
  if (voice) return { speaker: (voice[1] ?? "").trim() || "Unknown", text: line.slice(line.indexOf(">") + 1) };
  const prefix = PREFIX.exec(line);
  if (prefix) return { speaker: (prefix[1] ?? "").trim(), text: prefix[2] ?? "" };
  return { speaker: "Unknown", text: line };
}

export function readVtt(text: string): { segments: TranscriptSegment[]; skipped: number } {
  const segments: TranscriptSegment[] = [];
  let skipped = 0;
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const raw of stripBom(text).split(/\r\n|\r|\n/)) {
    if (raw.trim() === "") {
      if (current.length) blocks.push(current);
      current = [];
    } else {
      current.push(raw.trim());
    }
  }
  if (current.length) blocks.push(current);

  blocks.forEach((lines, index) => {
    const first = lines[0] ?? "";
    if (index === 0 && first.startsWith("WEBVTT")) return;
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(first)) return;
    const timingAt = TIMING.test(first) ? 0 : TIMING.test(lines[1] ?? "") ? 1 : -1;
    if (timingAt < 0) {
      skipped += 1;
      return;
    }
    const m = TIMING.exec(lines[timingAt] ?? "");
    const body = lines.slice(timingAt + 1);
    if (!m || body.length === 0) {
      skipped += 1;
      return;
    }
    const start = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const { speaker, text: firstText } = splitSpeaker(body[0] ?? "");
    const joined = [firstText, ...body.slice(1)]
      .join(" ")
      .replace(/<\/v>/g, "")
      .trim();
    if (!joined) {
      skipped += 1;
      return;
    }
    segments.push({ speaker, start_seconds: start, text: joined });
  });
  return { segments, skipped };
}
