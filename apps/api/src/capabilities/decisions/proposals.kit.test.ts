import { randomUUID } from "node:crypto";
import type { ActionClass } from "@mycrm/shared";
import type pg from "pg";
import { createApp } from "../../app";
import { createSession, loadSessionConfig, withWorkspace } from "../workspaces";
import { createProposal, registerHandler, StaleProposalError } from "./index";

export const sessionConfig = loadSessionConfig({ SESSION_SECRET: "t".repeat(40), PUBLIC_URL: "http://localhost:8090" });

export const ran: Record<string, number> = {};

type Payload = { kind?: string; marker?: string };

let registered = false;

// One handler per class, dispatching on payload.kind; the marker is a company row written on the handler's client.
export function registerTestHandlers(): void {
  if (registered) return;
  registered = true;
  const handler = async (client: pg.PoolClient, proposal: { payload: Record<string, unknown> }) => {
    const { kind, marker = "" } = proposal.payload as Payload;
    ran[marker] = (ran[marker] ?? 0) + 1;
    await client.query(
      "insert into companies (workspace_id, name) values (nullif(current_setting('app.workspace_id', true), '')::uuid, $1)",
      [marker],
    );
    if (kind === "throw") throw new Error("handler broke");
    if (kind === "stale") throw new StaleProposalError("stage-changed");
  };
  for (const actionClass of ["internal_write", "external_send", "delete"] as const) registerHandler(actionClass, handler);
}

export type ProposalRow = {
  status: string;
  decided_by: string | null;
  decided_at: Date | null;
  reject_reason: string | null;
  workspace_id: string;
  evidence_quote: string;
  payload: unknown;
  fresh: boolean | null;
};

export function makeEnv(getPool: () => pg.Pool) {
  const workspaces: string[] = [];
  const users: string[] = [];
  const person = (id: string) => ({ kind: "person" as const, id });

  const addUser = async (ws: string, role: "admin" | "member" | "viewer") => {
    const pool = getPool();
    const user = randomUUID();
    users.push(user);
    await pool.query("insert into users (id, email) values ($1, $2)", [user, `${user}@t.test`]);
    await pool.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, $3)", [ws, user, role]);
    const made = await withWorkspace(pool, ws, (c) => createSession(c, { userId: user, workspaceId: ws }, sessionConfig));
    return { user, cookie: made.cookie.split(";")[0] ?? "" };
  };

  const newWorkspace = async () => {
    const ws = randomUUID();
    workspaces.push(ws);
    await getPool().query("insert into workspaces (id, name) values ($1, 'Inbox')", [ws]);
    const admin = await addUser(ws, "admin");
    const member = await addUser(ws, "member");
    const member2 = await addUser(ws, "member");
    const viewer = await addUser(ws, "viewer");
    return { ws, admin, member, member2, viewer };
  };

  const mk = async (ws: string, user: string, over: { kind?: string; actionClass?: ActionClass; quote?: string } = {}) => {
    const marker = `marker-${randomUUID()}`;
    const stored = await withWorkspace(
      getPool(),
      ws,
      (c) =>
        createProposal(c, {
          actionClass: over.actionClass ?? "internal_write",
          payload: { kind: over.kind ?? "marker", marker },
          summary: "Move Acme to won",
          sourceType: "message",
          sourceId: `msg-${randomUUID()}`,
          evidenceQuote: over.quote ?? `quote ${marker}`,
        }),
      person(user),
    );
    return { id: stored.id, marker };
  };

  const send = (method: string, path: string, cookie: string | null, body?: unknown, pool: pg.Pool = getPool()) =>
    createApp({ dbReady: async () => true, workspaces: { pool, session: sessionConfig } }).request(path, {
      method,
      headers: { ...(cookie ? { cookie } : {}), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });

  const row = async (ws: string, id: string): Promise<ProposalRow | undefined> =>
    (
      await withWorkspace(getPool(), ws, (c) =>
        c.query<ProposalRow>(
          `select status, decided_by, decided_at, reject_reason, workspace_id, evidence_quote, payload,
                  decided_at > now() - interval '1 minute' as fresh
             from proposals where id = $1`,
          [id],
        ),
      )
    ).rows[0];

  const markers = async (ws: string, marker: string) =>
    Number(
      (
        await withWorkspace(getPool(), ws, (c) =>
          c.query<{ n: number }>("select count(*)::int as n from companies where name = $1", [marker]),
        )
      ).rows[0]?.n,
    );

  const cleanup = async () => {
    const pool = getPool();
    await pool.query("delete from workspaces where id = any($1)", [workspaces]);
    await pool.query("delete from users where id = any($1)", [users]);
  };

  return { person, addUser, newWorkspace, mk, send, row, markers, cleanup };
}
