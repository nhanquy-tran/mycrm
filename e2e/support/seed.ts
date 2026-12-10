import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { BrowserContext } from "@playwright/test";
import pg from "pg";
import { baseUrl, databaseUrl, sessionSecret } from "./env";

export type Role = "admin" | "member" | "viewer";
export type SeededUser = { userId: string; email: string; displayName: string; role: Role };
export type SeededWorkspace = { workspaceId: string; workspaceName: string; tag: string; user: SeededUser };

export const SESSION_COOKIE = "mycrm_session";

export function createPool(): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl, max: 4 });
}

export const uniqueTag = (): string => randomBytes(4).toString("hex");

// Same HMAC labels as apps/api workspaces/session.ts: the cookie carries token.mac("cookie"), the row stores mac("session").
const mac = (label: string, value: string) => createHmac("sha256", sessionSecret).update(`${label}:${value}`);
const signedCookieValue = (token: string) => `${token}.${mac("cookie", token).digest("base64url")}`;
const tokenHash = (token: string) => mac("session", token).digest("hex");

export async function addUser(db: pg.Pool, workspaceId: string, role: Role, tag = uniqueTag()): Promise<SeededUser> {
  const email = `e2e-${role}-${tag}@example.test`;
  const displayName = `E2E ${role} ${tag}`;
  const client = await db.connect();
  try {
    await client.query("begin");
    const user = await client.query<{ id: string }>("insert into users (email, display_name) values ($1, $2) returning id", [
      email,
      displayName,
    ]);
    const userId = user.rows[0]?.id;
    if (!userId) throw new Error("user insert returned no id");
    await client.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [workspaceId, userId, role]);
    await client.query("commit");
    return { userId, email, displayName, role };
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

export async function seedWorkspace(db: pg.Pool, role: Role): Promise<SeededWorkspace> {
  const tag = uniqueTag();
  const workspaceName = `E2E workspace ${tag}`;
  const ws = await db.query<{ id: string }>("insert into workspaces (name) values ($1) returning id", [workspaceName]);
  const workspaceId = ws.rows[0]?.id;
  if (!workspaceId) throw new Error("workspace insert returned no id");
  const user = await addUser(db, workspaceId, role, tag);
  return { workspaceId, workspaceName, tag, user };
}

export async function createSessionCookie(db: pg.Pool, workspaceId: string, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    "insert into sessions (workspace_id, user_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '1 day')",
    [workspaceId, userId, tokenHash(token)],
  );
  return signedCookieValue(token);
}

export async function signIn(context: BrowserContext, db: pg.Pool, workspaceId: string, user: SeededUser): Promise<void> {
  const value = await createSessionCookie(db, workspaceId, user.userId);
  await context.clearCookies({ name: SESSION_COOKIE });
  await context.addCookies([{ name: SESSION_COOKIE, value, url: baseUrl, httpOnly: true, sameSite: "Lax" }]);
}

export async function seedStages(db: pg.Pool, workspaceId: string, names: string[]): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const [position, name] of names.entries()) {
    const r = await db.query<{ id: string }>(
      "insert into pipeline_stages (workspace_id, name, position) values ($1, $2, $3) returning id",
      [workspaceId, name, position],
    );
    const id = r.rows[0]?.id;
    if (!id) throw new Error("stage insert returned no id");
    ids[name] = id;
  }
  return ids;
}

export async function seedContact(
  db: pg.Pool,
  workspaceId: string,
  c: { firstName: string; lastName?: string; email?: string },
): Promise<string> {
  const r = await db.query<{ id: string }>(
    "insert into contacts (workspace_id, first_name, last_name, email) values ($1, $2, $3, $4) returning id",
    [workspaceId, c.firstName, c.lastName ?? null, c.email ?? null],
  );
  const id = r.rows[0]?.id;
  if (!id) throw new Error("contact insert returned no id");
  return id;
}

export async function seedDeal(db: pg.Pool, workspaceId: string, d: { name: string; stageId: string | null }): Promise<string> {
  const r = await db.query<{ id: string }>("insert into deals (workspace_id, name, stage_id) values ($1, $2, $3) returning id", [
    workspaceId,
    d.name,
    d.stageId,
  ]);
  const id = r.rows[0]?.id;
  if (!id) throw new Error("deal insert returned no id");
  return id;
}

// A pending stage-move proposal as the stage check would leave it: evidence quote from a mail, no model call.
export async function seedStageMoveProposal(
  db: pg.Pool,
  workspaceId: string,
  p: { dealId: string; fromStageId: string; toStageId: string; summary: string; quote: string },
): Promise<string> {
  const r = await db.query<{ id: string }>(
    `insert into proposals (workspace_id, action_class, payload, summary, source_type, source_id, evidence_quote, dedupe_key)
     values ($1, 'stage_move', $2, $3, 'message', $4, $5, $6) returning id`,
    [
      workspaceId,
      JSON.stringify({ kind: "stage.move", dealId: p.dealId, fromStageId: p.fromStageId, toStageId: p.toStageId }),
      p.summary,
      `e2e-message-${randomUUID()}`,
      p.quote,
      `e2e:stage:${randomUUID()}`,
    ],
  );
  const id = r.rows[0]?.id;
  if (!id) throw new Error("proposal insert returned no id");
  return id;
}
