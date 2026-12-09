import { randomUUID } from "node:crypto";
import { createPool } from "@mycrm/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkAuditCoverage } from "./index";

const url = process.env.DATABASE_URL;
const enabled = Boolean(url) || Boolean(process.env.CI);

describe.skipIf(!enabled)("audit trigger coverage (database)", () => {
  let pool: pg.Pool;
  const scratch = `audit_cov_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

  beforeAll(async () => {
    if (!url) throw new Error("DATABASE_URL is required in CI");
    pool = createPool(url);
    await pool.query(`create schema ${scratch}`);
    await pool.query(`create table ${scratch}.widgets (id uuid primary key, workspace_id uuid)`);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`drop schema if exists ${scratch} cascade`);
    await pool.end();
  });

  it("WSP-85 a tenant table without the trigger fails the coverage test", async () => {
    expect(await checkAuditCoverage(pool, scratch)).toEqual(["no audit trigger: widgets"]);
    expect(await checkAuditCoverage(pool, "public")).toEqual([]);
    expect(await checkAuditCoverage(pool)).toEqual([]);
  });
});
