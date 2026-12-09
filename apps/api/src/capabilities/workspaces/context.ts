import type pg from "pg";
import type { Actor } from "@mycrm/shared";

export type { WorkspaceRole } from "@mycrm/shared";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KINDS: readonly string[] = ["person", "agent", "system"];

function assertActor(actor: Actor): void {
  const valid =
    KINDS.includes(actor.kind) &&
    (actor.kind === "system" ? actor.id === null : typeof actor.id === "string" && UUID.test(actor.id));
  if (!valid) throw new Error("actor must be person or agent with a uuid, or system without an id");
}

async function inTransaction<T>(
  pool: pg.Pool,
  workspaceId: string | null,
  fn: (client: pg.PoolClient) => Promise<T>,
  actor?: Actor,
): Promise<T> {
  if (actor) assertActor(actor);
  const client = await pool.connect();
  let rollbackError: Error | undefined;
  try {
    await client.query("begin");
    await client.query("set local role mycrm_app");
    if (workspaceId !== null) {
      await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
    }
    if (actor) {
      await client.query("select set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [
        actor.kind,
        actor.id ?? "",
      ]);
    }
    const result = await fn(client);
    const committed = await client.query("commit");
    if (committed?.command === "ROLLBACK") throw new Error("transaction was rolled back at commit");
    return result;
  } catch (err) {
    try {
      await client.query("rollback");
    } catch (rbErr) {
      rollbackError = rbErr instanceof Error ? rbErr : new Error("rollback failed");
    }
    throw err;
  } finally {
    // a truthy argument makes the pool destroy a client that may still be in a transaction
    if (rollbackError) client.release(rollbackError);
    else client.release();
  }
}

export async function withWorkspace<T>(
  pool: pg.Pool,
  workspaceId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
  actor?: Actor,
): Promise<T> {
  if (!UUID.test(workspaceId)) throw new Error("workspace id must be a uuid");
  return inTransaction(pool, workspaceId, fn, actor);
}

export async function withAppRole<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
  actor?: Actor,
): Promise<T> {
  return inTransaction(pool, null, fn, actor);
}
