import { randomUUID } from "node:crypto";
import type pg from "pg";

export type Finding = { table: string; check: string; detail: string };
export type IsolationFixture = (client: pg.PoolClient, workspaceId: string) => Promise<unknown>;
export type IsolationFixtures = Record<string, IsolationFixture>;
export type IsolationOptions = { schema?: string; fixtures: IsolationFixtures };

const APP_ROLE = "mycrm_app";

export const nonTenantAllowlist: Record<string, string> = {
  workspaces: "the tenant table itself; its id is the tenant",
  users: "a user can belong to several workspaces; visibility goes through workspace_members",
  user_identities: "an identity belongs to a user, who can be in several workspaces; only the definer function reads or writes it",
  schema_migrations: "migration bookkeeping, no tenant data",
};

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const errorCode = (e: unknown) => (e as { code?: string }).code;
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

type TableInfo = {
  name: string;
  oid: number;
  hasWorkspace: boolean;
  rls: boolean;
  forced: boolean;
  owner: string;
};

async function readTables(pool: pg.Pool, schema: string): Promise<TableInfo[]> {
  const r = await pool.query<{
    name: string;
    oid: number;
    has_workspace: boolean;
    rls: boolean;
    forced: boolean;
    owner: string;
  }>(
    `select c.relname as name, c.oid::int as oid,
            exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'workspace_id' and a.attnum > 0 and not a.attisdropped) as has_workspace,
            c.relrowsecurity as rls, c.relforcerowsecurity as forced,
            pg_get_userbyid(c.relowner) as owner
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relkind in ('r', 'p') and not c.relispartition
     order by c.relname`,
    [schema],
  );
  return r.rows.map((x) => ({
    name: x.name,
    oid: x.oid,
    hasWorkspace: x.has_workspace,
    rls: x.rls,
    forced: x.forced,
    owner: x.owner,
  }));
}

export async function tenantTables(pool: pg.Pool, schema = "public"): Promise<string[]> {
  return (await readTables(pool, schema)).filter((t) => t.hasWorkspace).map((t) => t.name);
}

const commands = [
  { name: "select", polcmd: "r" },
  { name: "insert", polcmd: "a" },
  { name: "update", polcmd: "w" },
  { name: "delete", polcmd: "d" },
] as const;

async function catalogChecks(pool: pg.Pool, table: TableInfo): Promise<Finding[]> {
  const findings: Finding[] = [];
  const add = (check: string, detail: string) => findings.push({ table: table.name, check, detail });
  if (!table.rls) add("rls-enabled", "rls not enabled");
  if (!table.forced) add("rls-forced", "rls not forced");
  if (table.owner === APP_ROLE) add("owner", `${APP_ROLE} owns ${table.name}`);

  const policies = await pool.query<{ polcmd: string; applies: boolean }>(
    `select p.polcmd,
            (p.polroles = '{0}'::oid[] or (select oid from pg_roles where rolname = $2) = any (p.polroles)) as applies
     from pg_policy p where p.polrelid = $1::oid`,
    [table.oid, APP_ROLE],
  );
  const privileges = await pool.query<{ select: boolean; insert: boolean; update: boolean; delete: boolean }>(
    `select has_any_column_privilege($2, $1::oid, 'SELECT') as "select",
            has_any_column_privilege($2, $1::oid, 'INSERT') as "insert",
            has_any_column_privilege($2, $1::oid, 'UPDATE') as "update",
            has_table_privilege($2, $1::oid, 'DELETE') as "delete"`,
    [table.oid, APP_ROLE],
  );
  const granted = privileges.rows[0];
  for (const cmd of commands) {
    if (!granted?.[cmd.name]) continue;
    const covered = policies.rows.some((p) => p.applies && (p.polcmd === cmd.polcmd || p.polcmd === "*"));
    if (!covered) add("policy", `no ${cmd.name} policy`);
  }
  return findings;
}

async function roleChecks(pool: pg.Pool): Promise<Finding[]> {
  const r = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    "select rolsuper, rolbypassrls from pg_roles where rolname = $1",
    [APP_ROLE],
  );
  const role = r.rows[0];
  if (!role) return [{ table: APP_ROLE, check: "role", detail: `role ${APP_ROLE} does not exist` }];
  const findings: Finding[] = [];
  if (role.rolsuper) findings.push({ table: APP_ROLE, check: "role", detail: `${APP_ROLE} is a superuser` });
  if (role.rolbypassrls) findings.push({ table: APP_ROLE, check: "role", detail: `${APP_ROLE} has bypassrls` });
  return findings;
}

type Outcome = { denied: boolean; rows: number; error?: string };

async function asApp(
  client: pg.PoolClient,
  workspaceId: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<Outcome> {
  await client.query("savepoint iso_check");
  try {
    await client.query(`set local role ${APP_ROLE}`);
    if (workspaceId !== null) await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
    const r = await client.query(sql, params);
    return { denied: false, rows: r.rowCount ?? r.rows.length };
  } catch (e) {
    if (errorCode(e) === "42501") return { denied: true, rows: 0 };
    return { denied: false, rows: 0, error: errorMessage(e) };
  } finally {
    await client.query("rollback to savepoint iso_check");
  }
}

async function behaviourChecks(
  pool: pg.Pool,
  schema: string,
  table: TableInfo,
  fixture: IsolationFixture,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const add = (check: string, detail: string) => findings.push({ table: table.name, check, detail });
  const qualified = `${quote(schema)}.${quote(table.name)}`;
  const a = randomUUID();
  const b = randomUUID();
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("savepoint iso_fixture");
    try {
      await fixture(client, a);
      await fixture(client, b);
    } catch (e) {
      add("fixture", `fixture for ${table.name} failed: ${errorMessage(e)}`);
      return findings;
    }

    for (const [setting, label] of [[null, "unset"], ["", "empty"]] as const) {
      try {
        const counted = await countAsApp(client, setting, qualified);
        if (counted > 0) add("unset", `${label} workspace sees ${counted} rows`);
      } catch (e) {
        add("unset", `${label} workspace raised: ${errorMessage(e)}`);
      }
    }

    const readCount = await countAsApp(client, a, qualified, "workspace_id = $1", [b]);
    if (readCount > 0) add("select", `workspace A read ${readCount} rows of workspace B`);

    const copy = await client.query<{ row: unknown }>(
      `select to_jsonb(t) as row from ${qualified} t where workspace_id = $1 limit 1`,
      [b],
    );
    const bRow = copy.rows[0]?.row;
    if (bRow === undefined) {
      add("fixture", `fixture for ${table.name} inserted no row with workspace_id`);
    } else {
      const cols = await client.query<{ attname: string }>(
        `select attname from pg_attribute
         where attrelid = $1::oid and attnum > 0 and not attisdropped and attidentity = '' and attgenerated = ''
         order by attnum`,
        [table.oid],
      );
      const list = cols.rows.map((c) => quote(c.attname)).join(", ");
      const ins = await asApp(
        client,
        a,
        `insert into ${qualified} (${list}) select ${list} from jsonb_populate_record(null::${qualified}, $1::jsonb)`,
        [JSON.stringify(bRow)],
      );
      if (!ins.denied) add("insert", ins.error ? `insert failed unexpectedly: ${ins.error}` : "workspace A inserted a row for workspace B");
    }

    const updatable = await client.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
       where grantee = $1 and privilege_type = 'UPDATE' and table_schema = $2 and table_name = $3
       order by column_name`,
      [APP_ROLE, schema, table.name],
    );
    const setCol = quote(updatable.rows.find((c) => c.column_name !== "workspace_id")?.column_name ?? "workspace_id");
    const upd = await asApp(client, a, `update ${qualified} set ${setCol} = ${setCol} where workspace_id = $1`, [b]);
    if (upd.error) add("update", `update failed unexpectedly: ${upd.error}`);
    else if (upd.rows > 0) add("update", `workspace A updated ${upd.rows} rows of workspace B`);

    const del = await asApp(client, a, `delete from ${qualified} where workspace_id = $1`, [b]);
    if (del.error) add("delete", `delete failed unexpectedly: ${del.error}`);
    else if (del.rows > 0) add("delete", `workspace A deleted ${del.rows} rows of workspace B`);

    const move = await asApp(client, a, `update ${qualified} set workspace_id = $1 where workspace_id = $2`, [b, a]);
    if (move.error) add("move", `move failed unexpectedly: ${move.error}`);
    else if (move.rows > 0) add("move", `workspace A moved ${move.rows} rows to workspace B`);

    const still = await client.query<{ n: number }>(
      `select count(*)::int as n from ${qualified} where workspace_id = $1`,
      [b],
    );
    if ((still.rows[0]?.n ?? 0) < 1) add("update", "workspace B rows disappeared or changed workspace");
    return findings;
  } catch (e) {
    add("harness", `check failed: ${errorMessage(e)}`);
    return findings;
  } finally {
    try {
      await client.query("rollback");
    } finally {
      client.release();
    }
  }
}

async function countAsApp(
  client: pg.PoolClient,
  workspaceId: string | null,
  qualified: string,
  where = "true",
  params: unknown[] = [],
): Promise<number> {
  await client.query("savepoint iso_count");
  try {
    await client.query(`set local role ${APP_ROLE}`);
    if (workspaceId !== null) await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
    const r = await client.query<{ n: number }>(`select count(*)::int as n from ${qualified} where ${where}`, params);
    return r.rows[0]?.n ?? 0;
  } catch (e) {
    if (errorCode(e) === "42501") return 0;
    throw e;
  } finally {
    await client.query("rollback to savepoint iso_count");
  }
}

export async function checkIsolation(pool: pg.Pool, options: IsolationOptions): Promise<Finding[]> {
  const schema = options.schema ?? "public";
  const findings: Finding[] = [];
  const tables = await readTables(pool, schema);
  findings.push(...(await roleChecks(pool)));

  for (const table of tables) {
    if (!table.hasWorkspace) {
      if (!(table.name in nonTenantAllowlist)) {
        findings.push({
          table: table.name,
          check: "allowlist",
          detail: `no workspace_id and not allowlisted: ${table.name}`,
        });
      }
      continue;
    }
    findings.push(...(await catalogChecks(pool, table)));
    const fixture = options.fixtures[table.name];
    if (!fixture) {
      findings.push({ table: table.name, check: "fixture", detail: `no fixture for ${table.name}` });
      continue;
    }
    findings.push(...(await behaviourChecks(pool, schema, table, fixture)));
  }
  return findings;
}
