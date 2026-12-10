import type { AiRouter } from "@mycrm/ai";
import type { Actor } from "@mycrm/shared";
import { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { admit, createProposal, StaleProposalError, type StoredProposal } from "../decisions";
import { entitlements, getWorkspacePlan, getWorkspacePlanWith } from "../plans";
import { requireRole, withAppRole, withWorkspace } from "../workspaces";
import { readPlaybook, savePlaybookSection, type PlaybookSection } from "./playbook";
import { reviewTask, type ReviewChange, type ReviewFact } from "./tasks";

export type ReviewInput = { workspaceId: string; actor: Actor; now?: Date };
export type ReviewResult = { status: "done" | "skipped" | "failed" | "already_running"; code: string | null; proposed: number };
export type ReviewOptions = { report?: (line: string) => void; skipPlanCheck?: boolean };
export type ClaimMode = "job" | "now";
export type ClaimedReview = { id: string; attempts: number };

const SYSTEM: Actor = { kind: "system", id: null };
const SECTIONS: readonly PlaybookSection[] = ["audience", "approach", "stages"];
const MAX_FACTS = 50;
const MAX_BODY = 2000;
const MAX_CHANGES = 3;
const MAX_CITED = 5;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const SKIP_CODES = new Set(["cap_reached", "budget_unavailable"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const JOB_DUE = `memory_reviews.attempts < 3 and (
  (memory_reviews.status = 'failed' and memory_reviews.finished_at < now() - interval '1 hour')
  or (memory_reviews.status = 'running' and memory_reviews.started_at < now() - interval '10 minutes'))`;
const NOW_DUE = `memory_reviews.status <> 'running' or memory_reviews.started_at < now() - interval '10 minutes'`;

/** UTC Monday of the week holding `now`, as yyyy-mm-dd. */
function weekStartOf(now: Date): string {
  const back = (now.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back)).toISOString().slice(0, 10);
}

/** One `insert ... on conflict` statement on the caller's workspace transaction; null when not due or held. */
export async function claimReview(
  client: pg.PoolClient,
  input: { workspaceId: string; weekStart: string; mode: ClaimMode },
): Promise<ClaimedReview | null> {
  const res = await client.query<{ id: string; attempts: number }>(
    `insert into memory_reviews (workspace_id, week_start, status, attempts, started_at)
     values ($1, $2::date, 'running', 1, now())
     on conflict (workspace_id, week_start) do update
       set status = 'running', attempts = memory_reviews.attempts + 1, started_at = now(), finished_at = null, code = null
       where ${input.mode === "job" ? JOB_DUE : NOW_DUE}
     returning id, attempts`,
    [input.workspaceId, input.weekStart],
  );
  const row = res.rows[0];
  return row ? { id: row.id, attempts: Number(row.attempts) } : null;
}

type Outcome = { status: "done" | "skipped" | "failed"; code: string | null; proposed: number };

/** Ends the claimed run; false when the claim was reclaimed meanwhile. */
async function finish(
  client: pg.PoolClient,
  week: string,
  claimed: ClaimedReview,
  outcome: Outcome,
): Promise<boolean> {
  const res = await client.query(
    `update memory_reviews set status = $1, code = $2, proposed = $3, finished_at = now()
      where week_start = $4::date and status = 'running' and attempts = $5`,
    [outcome.status, outcome.code, outcome.proposed, week, claimed.attempts],
  );
  return (res.rowCount ?? 0) === 1;
}

const hasControl = (text: string): boolean => {
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || c === 127) return true;
  }
  return false;
};

type Kept = { section: PlaybookSection; body: string; factIds: string[] };

function keepChanges(raw: ReviewChange[], inputIds: Set<string>, current: Record<PlaybookSection, string | null>): Kept[] {
  const kept: Kept[] = [];
  const seen = new Set<string>();
  for (const change of raw) {
    const section = SECTIONS.find((s) => s === change.section);
    if (!section || seen.has(section)) continue;
    const body = change.body.trim();
    if (body.length < 1 || body.length > MAX_BODY || hasControl(body) || body === current[section]) continue;
    const ids = [...new Set(change.factIds)];
    if (ids.length < 1 || ids.length > MAX_CITED || !ids.every((id) => inputIds.has(id))) continue;
    seen.add(section);
    kept.push({ section, body, factIds: ids });
    if (kept.length >= MAX_CHANGES) break;
  }
  return kept;
}

type Prepared =
  | { kind: "none" }
  | { kind: "finished"; outcome: Outcome }
  | { kind: "call"; claimed: ClaimedReview; facts: ReviewFact[]; baseVersions: Record<PlaybookSection, number>; bodies: Record<PlaybookSection, string | null> };

/** Job mode when the actor is `system`, run-now mode for a person. */
export async function runPlaybookReview(pool: pg.Pool, ai: AiRouter, input: ReviewInput, options: ReviewOptions = {}): Promise<ReviewResult> {
  const { workspaceId, actor } = input;
  const now = input.now ?? new Date();
  const week = weekStartOf(now);
  const mode: ClaimMode = actor.kind === "system" ? "job" : "now";
  const request = { workspaceId, actor, actionClass: "settings" };
  const report = (status: string, code: string | null) =>
    options.report?.(`review workspace=${workspaceId} status=${status} code=${code ?? "-"}`);

  const prepared = await withWorkspace(
    pool,
    workspaceId,
    async (client): Promise<Prepared> => {
      const claimed = await claimReview(client, { workspaceId, weekStart: week, mode });
      if (!claimed) return { kind: "none" };
      const end = async (outcome: Outcome): Promise<Prepared> => {
        await finish(client, week, claimed, outcome);
        return { kind: "finished", outcome };
      };
      if (!options.skipPlanCheck && !entitlements(await getWorkspacePlanWith(client)).weeklyMemoryReview) {
        return end({ status: "skipped", code: "plan_limit", proposed: 0 });
      }
      const decision = await admit(client, request);
      if (decision.decision === "refuse") return end({ status: "skipped", code: "not_admitted", proposed: 0 });
      const since = new Date(now.getTime() - WEEK_MS);
      const found = await client.query<ReviewFact>(
        `select id, predicate, left(object, 200) as object from facts
          where retired_at is null and source = 'ai' and evidence_id is not null and recorded_at >= $1
          order by recorded_at desc, id limit ${MAX_FACTS}`,
        [since],
      );
      if (found.rows.length === 0) return end({ status: "done", code: null, proposed: 0 });
      const playbook = await readPlaybook(client);
      return {
        kind: "call",
        claimed,
        facts: found.rows,
        baseVersions: {
          audience: playbook.audience?.version ?? 0,
          approach: playbook.approach?.version ?? 0,
          stages: playbook.stages?.version ?? 0,
        },
        bodies: {
          audience: playbook.audience?.body ?? null,
          approach: playbook.approach?.body ?? null,
          stages: playbook.stages?.body ?? null,
        },
      };
    },
    actor,
  );

  if (prepared.kind === "none") return { status: "already_running", code: null, proposed: 0 };
  if (prepared.kind === "finished") {
    report(prepared.outcome.status, prepared.outcome.code);
    return prepared.outcome;
  }

  const { claimed, facts, baseVersions, bodies } = prepared;
  const fail = async (outcome: Outcome): Promise<ReviewResult> => {
    try {
      await withWorkspace(pool, workspaceId, (client) => finish(client, week, claimed, outcome), actor);
    } catch {
      // the stale running row is reclaimed after 10 minutes
    }
    report(outcome.status, outcome.code);
    return outcome;
  };

  let changes: ReviewChange[];
  try {
    const result = await ai.run(
      reviewTask,
      { facts, playbook: bodies },
      { workspaceId, ...(actor.kind === "person" && actor.id ? { actorUserId: actor.id } : {}) },
    );
    if (!result.ok) {
      return fail({ status: SKIP_CODES.has(result.error) ? "skipped" : "failed", code: result.error, proposed: 0 });
    }
    changes = result.output.changes;
  } catch {
    return fail({ status: "failed", code: "provider_error", proposed: 0 });
  }

  const kept = keepChanges(changes, new Set(facts.map((f) => f.id)), bodies);

  class Reclaimed extends Error {}
  try {
    const outcome = await withWorkspace(
      pool,
      workspaceId,
      async (client): Promise<Outcome> => {
        const decision = await admit(client, request);
        if (decision.decision === "refuse") {
          const out: Outcome = { status: "skipped", code: "not_admitted", proposed: 0 };
          if (!(await finish(client, week, claimed, out))) throw new Reclaimed();
          return out;
        }
        let proposed = 0;
        for (const change of kept) {
          const evidence = await client.query<{ source_type: string; source_id: string; quote: string | null }>(
            `select fv.source_type, fv.source_id, fv.quote from facts f join field_values fv on fv.id = f.evidence_id where f.id = $1`,
            [change.factIds[0]],
          );
          const row = evidence.rows[0];
          if (!row || row.quote === null) continue;
          await createProposal(client, {
            actionClass: "settings",
            payload: { kind: "memory.playbook", section: change.section, body: change.body, baseVersion: baseVersions[change.section], factIds: change.factIds },
            summary: `Playbook ${change.section}: ${change.body}`,
            sourceType: row.source_type as "message",
            sourceId: row.source_id,
            evidenceQuote: row.quote,
            dedupeKey: `memory.review:${week}:${change.section}`,
          });
          proposed += 1;
        }
        const out: Outcome = { status: "done", code: null, proposed };
        if (!(await finish(client, week, claimed, out))) throw new Reclaimed();
        return out;
      },
      actor,
    );
    report(outcome.status, outcome.code);
    return outcome;
  } catch (err) {
    if (err instanceof Reclaimed) return { status: "already_running", code: null, proposed: 0 };
    return fail({ status: "failed", code: "database_error", proposed: 0 });
  }
}

export async function runPlaybookReviewTick(pool: pg.Pool, ai: AiRouter, options: ReviewOptions & { now?: Date } = {}): Promise<void> {
  const report = options.report ?? ((line: string) => console.warn(line));
  const now = options.now ?? new Date();
  let ids: string[];
  try {
    const res = await withAppRole(pool, (c) => c.query("select * from list_review_workspaces($1::date)", [weekStartOf(now)]));
    ids = res.rows.map((r) => String(Object.values(r as Record<string, unknown>)[0]));
  } catch (err) {
    report(`review list failed code=${(err as { code?: string }).code ?? "error"}`);
    return;
  }
  for (const workspaceId of ids) {
    try {
      await runPlaybookReview(pool, ai, { workspaceId, actor: SYSTEM, now }, { report });
    } catch (err) {
      report(`review workspace=${workspaceId} status=failed code=${(err as { code?: string }).code ?? "error"}`);
    }
  }
}

type PlaybookPayload = { section: PlaybookSection; body: string; baseVersion: number };

function parsePayload(payload: Record<string, unknown>): PlaybookPayload {
  const { kind, section, body, baseVersion, factIds } = payload;
  const sectionOk = SECTIONS.find((s) => s === section);
  if (
    kind !== "memory.playbook" ||
    !sectionOk ||
    typeof body !== "string" ||
    body !== body.trim() ||
    body.length < 1 ||
    body.length > MAX_BODY ||
    typeof baseVersion !== "number" ||
    !Number.isInteger(baseVersion) ||
    baseVersion < 0 ||
    !Array.isArray(factIds)
  ) {
    throw new Error("invalid playbook payload");
  }
  return { section: sectionOk, body, baseVersion };
}

/** The `memory.playbook` branch of the settings approval handler; writes only through the passed client. */
export async function applyPlaybookProposal(client: pg.PoolClient, proposal: StoredProposal): Promise<void> {
  const { section, body, baseVersion } = parsePayload(proposal.payload);
  const actor = await client.query<{ id: string }>("select nullif(current_setting('app.actor_id', true), '') as id");
  const approver = actor.rows[0]?.id;
  if (!approver || !UUID.test(approver)) throw new Error("approver unknown");
  const current = (await readPlaybook(client))[section]?.version ?? 0;
  if (current !== baseVersion) throw new StaleProposalError("playbook-changed");
  const saved = await savePlaybookSection(client, section, body, baseVersion, approver);
  if (!saved.ok) throw new StaleProposalError("playbook-changed");
}

export function playbookReviewRoutes(deps: { pool: pg.Pool; ai?: AiRouter }): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.post("/playbook/review", requireRole("admin"), async (c) => {
    c.header("cache-control", "no-store");
    if (!deps.ai) return c.json({ error: "unavailable" }, 503);
    const session = c.get("session");
    try {
      if (!entitlements(await getWorkspacePlan(deps.pool, session.workspaceId)).weeklyMemoryReview) {
        return c.json({ error: "plan_limit" }, 403);
      }
      const result = await runPlaybookReview(deps.pool, deps.ai, {
        workspaceId: session.workspaceId,
        actor: { kind: "person", id: session.userId },
      });
      if (result.status === "already_running") return c.json({ error: "already_running" }, 409);
      if (result.status === "failed") return c.json({ error: "unavailable" }, 503);
      return c.json({ status: result.status, proposed: result.proposed });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });
  return app;
}
