import { readFile } from "node:fs/promises";

export type TaskScores = Record<string, { precision: number; recall: number }>;
export type ThresholdResult = { ok: boolean; failures: string[] };

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export async function checkThresholds(scores: TaskScores, file: string): Promise<ThresholdResult> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return { ok: false, failures: ["thresholds file missing or unreadable"] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, failures: ["thresholds file is not valid JSON"] };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, failures: ["thresholds file is not an object"] };
  }
  const table = parsed as Record<string, unknown>;
  const tasks = Object.keys(scores);
  if (tasks.length === 0) return { ok: false, failures: ["no task was scored"] };

  const failures: string[] = [];
  for (const task of tasks) {
    const score = scores[task];
    const entry = table[task];
    const limit = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>) : null;
    if (!score || !limit || !isNumber(limit.precision) || !isNumber(limit.recall)) {
      failures.push(`${task}: no valid threshold entry`);
      continue;
    }
    if (!(score.precision >= limit.precision)) failures.push(`${task} precision ${score.precision.toFixed(3)} below ${limit.precision}`);
    if (!(score.recall >= limit.recall)) failures.push(`${task} recall ${score.recall.toFixed(3)} below ${limit.recall}`);
  }
  return { ok: failures.length === 0, failures };
}
