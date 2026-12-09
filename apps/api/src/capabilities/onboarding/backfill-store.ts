import type pg from "pg";
import type { Actor } from "@mycrm/shared";
import { withWorkspace } from "../workspaces";
import type { BackfillRow } from "./progress";

export type Who = { workspaceId: string; userId: string };

export type JobRow = BackfillRow & {
  id: string;
  accountEmail: string;
  windowStart: Date;
  pageToken: string | null;
  generation: number;
};

type Row = {
  id: string;
  account_email: string;
  window_start: Date;
  status: "running" | "done";
  page_token: string | null;
  processed: number;
  total_estimate: number | null;
  generation: number;
  started_at: Date;
  updated_at: Date;
};

const COLUMNS =
  "id, account_email, window_start, status, page_token, processed, total_estimate, generation, started_at, updated_at";

const toJob = (r: Row): JobRow => ({
  id: r.id,
  accountEmail: r.account_email,
  windowStart: r.window_start,
  status: r.status,
  pageToken: r.page_token,
  processed: r.processed,
  totalEstimate: r.total_estimate,
  generation: r.generation,
  startedAt: r.started_at,
  updatedAt: r.updated_at,
});

const SYSTEM: Actor = { kind: "system", id: null };

function inUser<T>(pool: pg.Pool, who: Who, actor: Actor, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  return withWorkspace(
    pool,
    who.workspaceId,
    async (c) => {
      await c.query("select set_config('app.user_id', $1, true)", [who.userId]);
      return fn(c);
    },
    actor,
  );
}

export async function startJob(
  pool: pg.Pool,
  who: Who,
  conn: { id: string; accountEmail: string },
  windowStart: Date,
): Promise<JobRow> {
  return inUser(pool, who, { kind: "person", id: who.userId }, async (c) => {
    await c.query(
      `insert into onboarding_backfills (workspace_id, user_id, connection_id, account_email, window_start)
       values ($1, $2, $3, $4, $5)
       on conflict (connection_id) do update
         set account_email = excluded.account_email, window_start = excluded.window_start, status = 'running',
             page_token = null, processed = 0, total_estimate = null, started_at = now(), updated_at = now(),
             finished_at = null, generation = onboarding_backfills.generation + 1
         where onboarding_backfills.account_email <> excluded.account_email`,
      [who.workspaceId, who.userId, conn.id, conn.accountEmail, windowStart],
    );
    const r = await c.query<Row>(`select ${COLUMNS} from onboarding_backfills where connection_id = $1`, [conn.id]);
    const row = r.rows[0];
    if (!row) throw new Error("backfill job missing after start");
    return toJob(row);
  });
}

export async function getJob(pool: pg.Pool, who: Who, connectionId: string, accountEmail: string): Promise<JobRow | null> {
  const r = await inUser(pool, who, { kind: "person", id: who.userId }, (c) =>
    c.query<Row>(`select ${COLUMNS} from onboarding_backfills where connection_id = $1 and account_email = $2`, [
      connectionId,
      accountEmail,
    ]),
  );
  return r.rows[0] ? toJob(r.rows[0]) : null;
}

export async function getRunningJob(pool: pg.Pool, who: Who, accountEmail: string): Promise<JobRow | null> {
  const r = await inUser(pool, who, SYSTEM, (c) =>
    c.query<Row>(
      `select ${COLUMNS} from onboarding_backfills where user_id = $1 and account_email = $2 and status = 'running'`,
      [who.userId, accountEmail],
    ),
  );
  return r.rows[0] ? toJob(r.rows[0]) : null;
}

// One guarded update per page: it matches nothing when another run advanced or reset the job.
export async function checkpoint(
  pool: pg.Pool,
  who: Who,
  job: JobRow,
  next: string | null,
  count: number,
  estimate: number | null,
): Promise<boolean> {
  const r = await inUser(pool, who, SYSTEM, (c) =>
    c.query(
      `update onboarding_backfills
          set page_token = $4::text, processed = processed + $5::int,
              total_estimate = coalesce(total_estimate, $6::int), updated_at = now(),
              status = case when $4::text is null then 'done' else 'running' end,
              finished_at = case when $4::text is null then now() else null end
        where id = $1 and status = 'running' and generation = $2 and page_token is not distinct from $3::text`,
      [job.id, job.generation, job.pageToken, next, count, estimate],
    ),
  );
  return (r.rowCount ?? 0) === 1;
}
