import { Hono } from "hono";
import type pg from "pg";
import type { AiRouter } from "@mycrm/ai";
import type { AtRiskDealView, BriefView } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { listMeetings, listReleasedMail } from "../capture";
import { listBriefSignals, type BriefDealSignal } from "../records";
import { withWorkspace } from "../workspaces";
import { explainDeal, explainInput, rulesSentence } from "./explain";
import { evaluateRisk, NO_ACTIVITY_DAYS, type RiskInput } from "./risk";

export type BriefDeps = { pool: pg.Pool; ai: AiRouter; now?: () => Date };

const EXPLAINED = 10;
const MAX_READS = 8;
const DAY = 24 * 60 * 60 * 1000;

// capture reads give timestamps without a zone (UTC); the brief returns ISO instants
const toIso = (at: string): string => new Date(/(Z|[+-]\d\d:?\d\d)$/.test(at) ? at : `${at}Z`).toISOString();

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function briefRoutes(deps: BriefDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/briefs/today", async (c) => {
    const session = c.get("session");
    const workspaceId = session.workspaceId;
    const now = (deps.now ?? (() => new Date()))();

    let signals;
    let inputs: RiskInput[];
    try {
      signals = await withWorkspace(deps.pool, workspaceId, (client) => listBriefSignals(client), {
        kind: "person",
        id: session.userId,
      });
      const staleBefore = now.getTime() - NO_ACTIVITY_DAYS * DAY;
      const recordStale = (d: BriefDealSignal) => {
        const times = [d.lastNoteAt, d.lastCompletedTaskAt].filter((t): t is string => t !== null).map(Date.parse);
        return (times.length > 0 ? Math.max(...times) : Date.parse(d.createdAt)) < staleBefore;
      };
      inputs = await mapLimited(signals.deals, MAX_READS, async (d): Promise<RiskInput> => {
        if (!d.contactEmail || !recordStale(d)) return { ...d, lastMailAt: null, lastMeetingAt: null };
        const [mail, meetings] = await Promise.all([
          listReleasedMail(deps.pool, workspaceId, [d.contactEmail], null, 1),
          listMeetings(deps.pool, workspaceId, { addresses: [d.contactEmail], domains: [] }, null, 1),
        ]);
        const mailAt = mail[0]?.at;
        const meetingAt = meetings[0]?.at;
        return { ...d, lastMailAt: mailAt ? toIso(mailAt) : null, lastMeetingAt: meetingAt ? toIso(meetingAt) : null };
      });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }

    const byId = new Map(inputs.map((d) => [d.id, d]));
    const risked = evaluateRisk(inputs, now);
    const atRisk: AtRiskDealView[] = await Promise.all(
      risked.map(async (deal, index): Promise<AtRiskDealView> => {
        const input = explainInput(deal, byId.get(deal.id) ?? { createdAt: now.toISOString(), updatedAt: now.toISOString(), overdueTaskCount: 0 }, now);
        if (index < EXPLAINED) return { ...deal, ...(await explainDeal(deps.ai, workspaceId, deal, input)) };
        return { ...deal, reason: rulesSentence(deal, input), reasonSource: "rules" };
      }),
    );

    const body: BriefView = { generatedAt: now.toISOString(), truncated: signals.truncated, tasks: signals.tasks, atRisk };
    return c.json(body);
  });

  return app;
}
