import { Hono } from "hono";
import type { AiRouter } from "@mycrm/ai";
import type pg from "pg";
import type { AppEnv } from "../../app";
import { requireRole, withWorkspace } from "../workspaces";

export type PlaybookSection = "audience" | "approach" | "stages";
export type PlaybookEntry = { section: PlaybookSection; version: number; body: string; updatedAt: string };
export type PlaybookEntries = Record<PlaybookSection, PlaybookEntry | null>;
export type PlaybookDeps = { pool: pg.Pool; ai?: AiRouter };

const SECTIONS: readonly string[] = ["audience", "approach", "stages"];
const MAX_BODY = 2000;
const WORKSPACE = "nullif(current_setting('app.workspace_id', true), '')::uuid";

export async function readPlaybook(client: pg.PoolClient): Promise<PlaybookEntries> {
  const out: PlaybookEntries = { audience: null, approach: null, stages: null };
  try {
    const res = await client.query(
      `select distinct on (section) section, version, body, created_at
       from playbook_versions order by section, version desc`,
    );
    for (const r of res.rows as { section: string; version: number; body: string; created_at: Date | string }[]) {
      if (!SECTIONS.includes(r.section)) continue;
      const section = r.section as PlaybookSection;
      out[section] = { section, version: Number(r.version), body: r.body, updatedAt: new Date(r.created_at).toISOString() };
    }
  } catch {
    throw new Error("playbook_unavailable");
  }
  return out;
}

export async function seedStagesEntry(client: pg.PoolClient, names: string[]): Promise<void> {
  await client.query(
    `insert into playbook_versions (workspace_id, section, version, body, source)
     values (${WORKSPACE}, 'stages', 1, $1, 'seed')
     on conflict (workspace_id, section, version) do nothing`,
    [names.join("\n")],
  );
}

type SaveResult = { ok: true; version: number } | { ok: false; currentVersion: number };

export async function savePlaybookSection(
  client: pg.PoolClient,
  section: PlaybookSection,
  body: string,
  expectedVersion: number,
  actorId: string,
): Promise<SaveResult> {
  await client.query("select pg_advisory_xact_lock(hashtext('playbook:' || current_setting('app.workspace_id', true) || ':' || $1))", [
    section,
  ]);
  const cur = await client.query("select version, body from playbook_versions where section = $1 order by version desc limit 1", [section]);
  const row = cur.rows[0] as { version: number; body: string } | undefined;
  const current = row ? Number(row.version) : 0;
  if (current !== expectedVersion) return { ok: false, currentVersion: current };
  if (row && current > 0 && row.body === body) return { ok: true, version: current };
  await client.query(
    `insert into playbook_versions (workspace_id, section, version, body, source, actor_id)
     values (${WORKSPACE}, $1, $2, $3, 'person', $4)`,
    [section, current + 1, body, actorId],
  );
  return { ok: true, version: current + 1 };
}

function parseSave(raw: unknown): { body: string; expectedVersion: number } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { body, expectedVersion } = raw as { body?: unknown; expectedVersion?: unknown };
  if (typeof body !== "string") return null;
  const trimmed = body.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_BODY) return null;
  if (typeof expectedVersion !== "number" || !Number.isInteger(expectedVersion) || expectedVersion < 0) return null;
  return { body: trimmed, expectedVersion };
}

export function playbookRoutes(deps: PlaybookDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get("/playbook", async (c) => {
    c.header("cache-control", "no-store");
    try {
      const entries = await withWorkspace(deps.pool, c.get("session").workspaceId, (client) => readPlaybook(client));
      return c.json({ entries });
    } catch {
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.put("/playbook/:section", requireRole("admin"), async (c) => {
    c.header("cache-control", "no-store");
    const section = c.req.param("section");
    if (!SECTIONS.includes(section)) return c.json({ error: "not_found" }, 404);
    const input = parseSave(await c.req.json().catch(() => null));
    if (!input) return c.json({ error: "invalid_playbook" }, 400);
    const session = c.get("session");
    try {
      const result = await withWorkspace(
        deps.pool,
        session.workspaceId,
        (client) => savePlaybookSection(client, section as PlaybookSection, input.body, input.expectedVersion, session.userId),
        { kind: "person", id: session.userId },
      );
      if (!result.ok) return c.json({ error: "version_conflict", currentVersion: result.currentVersion }, 409);
      return c.json({ version: result.version });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") return c.json({ error: "version_conflict" }, 409);
      return c.json({ error: "unavailable" }, 503);
    }
  });

  return app;
}
