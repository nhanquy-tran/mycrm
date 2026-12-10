import type { AiRouter } from "@mycrm/ai";
import type { Actor } from "@mycrm/shared";
import type pg from "pg";
import { maskEmails } from "../ask";
import { admit } from "../decisions";
import { withAppRole, withWorkspace } from "../workspaces";
import { isUuid, type Scope } from "./store";
import { MAX_POINTS, meetingSummarise } from "./summary-task";

export type SummarySegment = { start_seconds: number; speaker: string; text: string };
export type RawPoint = { text: string; cites: number[]; quote: string };
export type SummaryPoint = { text: string; cites: number[] };

export type SummaryView = {
  transcriptId: string;
  status: "claimed" | "done" | "held";
  reasonCode: string | null;
  points: SummaryPoint[];
  updatedAt: string;
};

export type SummariseInput = {
  workspaceId: string;
  transcriptId: string;
  /** The member who asked, or null for the worker (system). */
  userId: string | null;
  mode: "route" | "tick";
};

export type SummariseResult =
  | { status: "done"; points: SummaryPoint[] }
  | { status: "held"; reasonCode: string }
  | { status: "in_progress" }
  | { status: "not_found" }
  | { status: "unavailable" };

export type SummariseOptions = { report?: (line: string) => void };

const SYSTEM: Actor = { kind: "system", id: null };
const MAX_INPUT_CHARS = 60_000;
const SWEEP_LIMIT = 5;

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();
// maskEmails backtracks quadratically on a long run without "@", so only tokens that hold one are given to it
const mask = (text: string): string => text.split(/(\s+)/).map((t) => (t.includes("@") ? maskEmails(t) : t)).join("");
const fold = (text: string): string => squash(text).toLowerCase();

export function keepSupportedPoints(points: RawPoint[], segments: SummarySegment[]): SummaryPoint[] {
  const textsAt = new Map<number, string[]>();
  for (const s of segments) textsAt.set(s.start_seconds, [...(textsAt.get(s.start_seconds) ?? []), fold(s.text)]);
  const kept: SummaryPoint[] = [];
  for (const p of points) {
    if (kept.length >= MAX_POINTS) break;
    const quote = fold(p.quote);
    if (quote === "" || p.cites.length === 0) continue;
    if (!p.cites.every((c) => textsAt.has(c))) continue;
    if (!p.cites.some((c) => (textsAt.get(c) ?? []).some((t) => t.includes(quote)))) continue;
    kept.push({ text: p.text, cites: p.cites });
  }
  return kept;
}

type Prior = "none" | "claimed" | "done" | "held";
type Claim = { kind: "not_found" } | { kind: "refused" } | { kind: "busy" } | { kind: "claimed"; prior: Prior; segments: SummarySegment[] };

const ELIGIBLE_TICK =
  "(s.status = 'held' and s.attempts < 3 and s.reason_code is distinct from 'too_long') or (s.status = 'claimed' and s.updated_at < now() - interval '10 minutes')";
const ELIGIBLE_ROUTE = "s.status in ('held', 'done') or (s.status = 'claimed' and s.updated_at < now() - interval '10 minutes')";

async function claim(pool: pg.Pool, input: SummariseInput, actor: Actor): Promise<Claim> {
  const { workspaceId, transcriptId, mode } = input;
  return withWorkspace(
    pool,
    workspaceId,
    async (client): Promise<Claim> => {
      const exists = await client.query("select 1 from transcripts where id = $1", [transcriptId]);
      if (exists.rows.length === 0) return { kind: "not_found" };
      const decision = await admit(client, { workspaceId, actor, actionClass: "internal_write" });
      if (decision.decision !== "run") return { kind: "refused" };

      const before = await client.query<{ status: Prior }>("select status from transcript_summaries where transcript_id = $1 for update", [transcriptId]);
      const guard = mode === "route" ? ELIGIBLE_ROUTE : ELIGIBLE_TICK;
      const taken = await client.query(
        `insert into transcript_summaries as s (workspace_id, transcript_id, status, attempts)
         values ($1, $2, 'claimed', 0)
         on conflict (transcript_id) do update
           set status = 'claimed', updated_at = now(), attempts = case when $3::text = 'route' then 0 else s.attempts end
           where ${guard}
         returning 1`,
        [workspaceId, transcriptId, mode],
      );
      if (taken.rows.length === 0) return { kind: "busy" };

      const rows = await client.query<SummarySegment>(
        "select start_seconds, speaker, text from transcript_segments where transcript_id = $1 order by position",
        [transcriptId],
      );
      return { kind: "claimed", prior: before.rows[0]?.status ?? "none", segments: rows.rows };
    },
    actor,
  );
}

type Outcome = { ok: true; points: SummaryPoint[]; model: string } | { ok: false; code: string };

async function conclude(pool: pg.Pool, input: SummariseInput, actor: Actor, prior: Prior, outcome: Outcome): Promise<boolean> {
  return withWorkspace(
    pool,
    input.workspaceId,
    async (client) => {
      if (outcome.ok) {
        const r = await client.query(
          `update transcript_summaries set status = 'done', reason_code = null, attempts = 0, points = $2::jsonb, model = $3, updated_at = now()
            where transcript_id = $1 and status = 'claimed'`,
          [input.transcriptId, JSON.stringify(outcome.points), outcome.model],
        );
        return (r.rowCount ?? 0) > 0;
      }
      const r =
        prior === "done"
          ? await client.query("update transcript_summaries set status = 'done', updated_at = now() where transcript_id = $1 and status = 'claimed'", [input.transcriptId])
          : await client.query(
              `update transcript_summaries set status = 'held', reason_code = $2, attempts = attempts + 1, updated_at = now()
                where transcript_id = $1 and status = 'claimed'`,
              [input.transcriptId, outcome.code],
            );
      return (r.rowCount ?? 0) > 0;
    },
    actor,
  );
}

function render(segments: SummarySegment[]): string {
  return segments.map((s) => `[${s.start_seconds}] ${squash(mask(s.speaker))}: ${squash(mask(s.text))}`).join("\n");
}

export async function summariseTranscript(pool: pg.Pool, ai: AiRouter, input: SummariseInput, options: SummariseOptions = {}): Promise<SummariseResult> {
  const { workspaceId, transcriptId } = input;
  if (!isUuid(transcriptId)) return { status: "not_found" };
  const actor: Actor = input.userId ? { kind: "person", id: input.userId } : SYSTEM;
  const report = (line: string) => options.report?.(line);

  const claimed = await claim(pool, input, actor);
  if (claimed.kind === "not_found") return { status: "not_found" };
  if (claimed.kind === "refused") {
    report(`summarise not admitted workspace=${workspaceId} transcript=${transcriptId}`);
    return { status: "unavailable" };
  }
  if (claimed.kind === "busy") return { status: "in_progress" };

  const masked = claimed.segments.map((s) => ({ start_seconds: s.start_seconds, speaker: mask(s.speaker), text: mask(s.text) }));
  const transcript = render(claimed.segments);

  let outcome: Outcome;
  if (transcript.length > MAX_INPUT_CHARS) {
    outcome = { ok: false, code: "too_long" };
  } else {
    try {
      const run = await ai.run(meetingSummarise, { transcript }, { workspaceId });
      outcome = run.ok
        ? { ok: true, points: keepSupportedPoints(run.output.points, masked), model: run.model }
        : { ok: false, code: run.error === "input_invalid" || run.error === "unknown_task" ? "invalid_output" : run.error };
    } catch {
      outcome = { ok: false, code: "provider_error" };
    }
  }

  const written = await conclude(pool, input, actor, claimed.prior, outcome);
  if (!written) return { status: "in_progress" };
  if (outcome.ok) return { status: "done", points: outcome.points };
  report(`summarise held workspace=${workspaceId} transcript=${transcriptId} code=${outcome.code}`);
  return claimed.prior === "done" ? { status: "unavailable" } : { status: "held", reasonCode: outcome.code };
}

type SummaryRow = { status: SummaryView["status"]; reason_code: string | null; points: SummaryPoint[] | null; updated_at: Date };

export async function getSummary(pool: pg.Pool, scope: Scope, transcriptId: string): Promise<SummaryView | null> {
  if (!isUuid(transcriptId)) return null;
  return withWorkspace(pool, scope.workspaceId, async (client) => {
    const r = await client.query<SummaryRow>("select status, reason_code, points, updated_at from transcript_summaries where transcript_id = $1", [transcriptId]);
    const row = r.rows[0];
    if (!row) return null;
    const points = row.status === "done" ? (row.points ?? []).map((p) => ({ text: p.text, cites: p.cites })) : [];
    return { transcriptId, status: row.status, reasonCode: row.reason_code, points, updatedAt: row.updated_at.toISOString() };
  });
}

const errName = (err: unknown): string => (err instanceof Error ? err.constructor.name : "unknown");

export async function runSummariseTick(opts: { pool: pg.Pool; ai: AiRouter; report?: (line: string) => void }): Promise<void> {
  const report = opts.report ?? ((line: string) => console.error(line));
  let workspaces: string[];
  try {
    const listed = await withAppRole(opts.pool, (c) => c.query<{ id: string }>("select public.list_summary_workspaces() as id"), SYSTEM);
    workspaces = listed.rows.map((r) => r.id);
  } catch (err) {
    report(`summarise tick failed workspace=- error=${errName(err)}`);
    return;
  }
  for (const workspaceId of workspaces) {
    let ids: string[];
    try {
      ids = await withWorkspace(
        opts.pool,
        workspaceId,
        async (client) => {
          const r = await client.query<{ id: string }>(
            `select t.id from transcripts t left join transcript_summaries s on s.transcript_id = t.id
              where s.id is null or ${ELIGIBLE_TICK}
              order by t.created_at, t.id limit ${SWEEP_LIMIT}`,
          );
          return r.rows.map((row) => row.id);
        },
        SYSTEM,
      );
    } catch (err) {
      report(`summarise tick failed workspace=${workspaceId} error=${errName(err)}`);
      continue;
    }
    for (const transcriptId of ids) {
      try {
        await summariseTranscript(opts.pool, opts.ai, { workspaceId, transcriptId, userId: null, mode: "tick" }, { report });
      } catch (err) {
        report(`summarise failed workspace=${workspaceId} transcript=${transcriptId} error=${errName(err)}`);
      }
    }
  }
}
