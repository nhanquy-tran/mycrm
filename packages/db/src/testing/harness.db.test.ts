import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkIsolation, requireDatabaseUrl, type Finding } from "./index";

const url = requireDatabaseUrl(process.env);
const schema = "isolation_scratch";

const text = (f: Finding[], table: string) =>
  f.filter((x) => x.table === table).map((x) => `${x.check}: ${x.detail}`).join("\n");

describe.skipIf(!url)("isolation harness self-tests (scratch schema)", () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 2 });
    await pool.query(`drop schema if exists ${schema} cascade`);
    await pool.query(`create schema ${schema}`);
    await pool.query(`grant usage on schema ${schema} to mycrm_app`);
    const pol = "workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid";
    const cols = "id uuid primary key default gen_random_uuid(), workspace_id uuid not null";
    // widgets: RLS and policies, but no fixture
    await pool.query(`create table ${schema}.widgets (${cols})`);
    await pool.query(`alter table ${schema}.widgets enable row level security`);
    await pool.query(`alter table ${schema}.widgets force row level security`);
    await pool.query(`create policy p on ${schema}.widgets for select to mycrm_app using (${pol})`);
    await pool.query(`grant select on ${schema}.widgets to mycrm_app`);
    // not_forced: RLS enabled but not forced
    await pool.query(`create table ${schema}.not_forced (${cols})`);
    await pool.query(`alter table ${schema}.not_forced enable row level security`);
    await pool.query(`create policy p on ${schema}.not_forced for select to mycrm_app using (${pol})`);
    await pool.query(`grant select on ${schema}.not_forced to mycrm_app`);
    // no_delete_policy: forced, delete granted, only a select policy
    await pool.query(`create table ${schema}.no_delete_policy (${cols})`);
    await pool.query(`alter table ${schema}.no_delete_policy enable row level security`);
    await pool.query(`alter table ${schema}.no_delete_policy force row level security`);
    await pool.query(`create policy p on ${schema}.no_delete_policy for select to mycrm_app using (${pol})`);
    await pool.query(`grant select, delete on ${schema}.no_delete_policy to mycrm_app`);
    // owned: owned by the app role
    await pool.query(`create table ${schema}.owned (${cols})`);
    await pool.query(`alter table ${schema}.owned owner to mycrm_app`);
    // notes: no workspace_id and not allowlisted
    await pool.query(`create table ${schema}.notes (id uuid primary key default gen_random_uuid(), body text)`);
  });

  afterAll(async () => {
    if (!pool) return;
    try {
      await pool.query(`drop schema if exists ${schema} cascade`);
    } finally {
      await pool.end();
    }
  });

  const run = () => checkIsolation(pool, { schema, fixtures: {} });

  it("WSP-60 a new tenant table without a fixture fails the harness", async () => {
    const findings = await run();
    expect(text(findings, "widgets")).toContain("no fixture for widgets");
  });

  it("WSP-61 missing force or missing policy is reported", async () => {
    const findings = await run();
    expect(text(findings, "not_forced")).toContain("rls not forced");
    expect(text(findings, "no_delete_policy")).toContain("no delete policy");
  });

  it("WSP-61 an app role that owns a table is reported", async () => {
    const findings = await run();
    expect(text(findings, "owned")).toContain("mycrm_app owns");
  });

  it("WSP-66 an unlisted table without workspace_id fails", async () => {
    const findings = await run();
    expect(findings.map((f) => f.detail).join("\n")).toContain("no workspace_id and not allowlisted: notes");
  });
});
