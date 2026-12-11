import { randomUUID } from "node:crypto";
import { databaseEnabled, databaseUrl, useDatabase } from "@mycrm/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkAuditCoverage } from "./index";

describe.skipIf(!databaseEnabled)("audit trigger coverage (database)", () => {
  const { pool } = useDatabase();
  const scratch = `audit_cov_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

  beforeAll(async () => {
    await pool.query(`create schema ${scratch}`);
    await pool.query(`create table ${scratch}.widgets (id uuid primary key, workspace_id uuid)`);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.query(`drop schema if exists ${scratch} cascade`);
  });

  it("WSP-85 a tenant table without the trigger fails the coverage test", async () => {
    expect(await checkAuditCoverage(pool, scratch)).toEqual(["no audit trigger: widgets"]);
    expect(await checkAuditCoverage(pool, "public")).toEqual([]);
    expect(await checkAuditCoverage(pool)).toEqual([]);
  });
});
