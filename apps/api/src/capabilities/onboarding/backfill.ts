import { Hono } from "hono";
import type pg from "pg";
import type { BackfillProgress } from "@mycrm/shared";
import type { AppEnv } from "../../app";
import { captureSyncStore, refreshAccessToken, type CaptureItemInput } from "../capture";
import { activeConnection, listSyncTargets, readRefreshToken } from "../connections";
import { checkpoint, getJob, getRunningJob, startJob, type JobRow, type Who } from "./backfill-store";
import { backfillProgress } from "./progress";

export type { Who } from "./backfill-store";
export type BackfillDeps = { pool: pg.Pool; now?: () => Date };
export type BackfillTickDeps = {
  pool: pg.Pool;
  encryptionKey: Buffer;
  google: { clientId: string; clientSecret: string };
  fetch: typeof fetch;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 90;
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const TIMEOUT_MS = 20_000;
const PAGE_SIZE = 100;
const CONCURRENCY = 10;
const TIME_BOX_MS = 45_000;

class NotConnected extends Error {}
class HttpError extends Error {
  constructor(readonly status: number) {
    super(`provider responded ${status}`);
  }
}

export async function startBackfill(pool: pg.Pool, who: Who, now: () => Date = () => new Date()): Promise<BackfillProgress> {
  const conn = await activeConnection(pool, who);
  if (!conn) throw new NotConnected("no active connection");
  const job = await startJob(pool, who, conn, new Date(now().getTime() - WINDOW_DAYS * DAY_MS));
  return backfillProgress(job, now());
}

export function backfillRoutes(deps: BackfillDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const clock = () => (deps.now ?? (() => new Date()))();
  const whoOf = (s: { workspaceId: string; userId: string }): Who => ({ workspaceId: s.workspaceId, userId: s.userId });

  app.post("/onboarding/backfill", async (c) => {
    try {
      return c.json(await startBackfill(deps.pool, whoOf(c.get("session")), clock), 202);
    } catch (err) {
      if (err instanceof NotConnected) return c.json({ error: "not_connected" }, 404);
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.get("/onboarding/backfill", async (c) => {
    const who = whoOf(c.get("session"));
    try {
      const conn = await activeConnection(deps.pool, who);
      const job = conn && (await getJob(deps.pool, who, conn.id, conn.accountEmail));
      if (!job) return c.json({ error: "no_backfill" }, 404);
      return c.json(backfillProgress(job, clock()));
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}

type Json = Record<string, unknown>;

async function getJson(doFetch: typeof fetch, url: URL, accessToken: string): Promise<Json> {
  const res = await doFetch(url.toString(), {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError(res.status);
  const body: unknown = await res.json();
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("malformed provider response");
  return body as Json;
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const objects = (v: unknown): Json[] =>
  Array.isArray(v) ? v.filter((x): x is Json => typeof x === "object" && x !== null) : [];

// null: deleted before it was read, or without a sender; neither can be held
async function readMessage(doFetch: typeof fetch, accessToken: string, accountEmail: string, id: string): Promise<CaptureItemInput | null> {
  const url = new URL(`${GMAIL}/messages/${encodeURIComponent(id)}`);
  url.searchParams.set("format", "metadata");
  url.searchParams.append("metadataHeaders", "From");
  url.searchParams.append("metadataHeaders", "Subject");
  let msg: Json;
  try {
    msg = await getJson(doFetch, url, accessToken);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  }
  const headers = objects((msg.payload as Json | undefined)?.headers);
  const header = (name: string) => str(headers.find((h) => String(h.name).toLowerCase() === name)?.value);
  const from = header("from");
  const sender = from ? (/<([^>]+)>/.exec(from)?.[1] ?? from).trim() : null;
  if (!sender) return null;
  return { sourceId: `${accountEmail}:${id}`, sender, subject: header("subject"), snippet: str(msg.snippet) };
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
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

async function runJob(
  deps: BackfillTickDeps,
  store: ReturnType<typeof captureSyncStore>,
  who: Who,
  first: JobRow,
  accessToken: string,
): Promise<void> {
  const deadline = Date.now() + TIME_BOX_MS;
  let job = first;
  while (Date.now() < deadline) {
    const url = new URL(`${GMAIL}/messages`);
    url.searchParams.set("q", `after:${Math.floor(job.windowStart.getTime() / 1000)}`);
    url.searchParams.set("maxResults", String(PAGE_SIZE));
    if (job.pageToken) url.searchParams.set("pageToken", job.pageToken);
    const page = await getJson(deps.fetch, url, accessToken);
    const ids = objects(page.messages)
      .map((m) => str(m.id))
      .filter((id): id is string => id !== null);
    const next = str(page.nextPageToken);
    const size = typeof page.resultSizeEstimate === "number" && page.resultSizeEstimate >= 0 ? Math.floor(page.resultSizeEstimate) : null;

    const items = await mapLimited(ids, CONCURRENCY, (id) => readMessage(deps.fetch, accessToken, job.accountEmail, id));
    for (const item of items) if (item) await store.insertHeldItem(who.workspaceId, job.accountEmail, item);

    if (!(await checkpoint(deps.pool, who, job, next, ids.length, size))) return;
    if (!next) return;
    job = { ...job, pageToken: next };
  }
}

export async function runBackfillTick(deps: BackfillTickDeps): Promise<void> {
  let targets: Awaited<ReturnType<typeof listSyncTargets>>;
  try {
    targets = await listSyncTargets(deps.pool);
  } catch (err) {
    console.error("backfill: listing accounts failed", err);
    return;
  }
  const store = captureSyncStore(deps.pool);

  for (const t of targets) {
    const who = { workspaceId: t.workspaceId, userId: t.userId };
    try {
      const job = await getRunningJob(deps.pool, who, t.accountEmail);
      if (!job) continue;
      const refreshToken = await readRefreshToken({ pool: deps.pool, encryptionKey: deps.encryptionKey }, who);
      const accessToken = await refreshAccessToken({ fetch: deps.fetch, ...deps.google }, refreshToken);
      await runJob(deps, store, who, job, accessToken);
    } catch (err) {
      console.error("backfill: account skipped", err instanceof Error ? err.message : "failed");
    }
  }
}
