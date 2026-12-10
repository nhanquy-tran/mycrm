import { pathToFileURL } from "node:url";
import { createPool } from "@mycrm/db";
import type pg from "pg";
import { lowerStoredLevels } from "../decisions";
import { inOwnerTransaction, setPlan } from "../workspaces";
import { parsePlan } from "./entitlements";

export type PlanSetDeps = {
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
  createPool?: (connectionString: string) => pg.Pool;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLANS = ["free", "pro", "team"];
const USAGE = "Usage: npm run plan:set -- <workspace-uuid> <free|pro|team>";

// Returns the process exit code: 0 done or unchanged, 1 refused or failed.
export async function runPlanSet(argv: string[], deps: PlanSetDeps = {}): Promise<number> {
  const log = deps.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const env = deps.env ?? process.env;
  const [workspaceId, plan, ...rest] = argv;
  if (!workspaceId || !plan || rest.length > 0 || !UUID.test(workspaceId) || !PLANS.includes(plan)) {
    log(USAGE);
    return 1;
  }
  const url = env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL is not set");
    return 1;
  }
  let pool: pg.Pool | undefined;
  try {
    pool = (deps.createPool ?? createPool)(url);
    const result = await inOwnerTransaction(pool, async (client) => {
      const outcome = await setPlan(client, workspaceId, plan);
      if (outcome === "changed") await lowerStoredLevels(client, workspaceId, parsePlan(plan));
      return outcome;
    });
    if (result === "missing") {
      log("workspace not found");
      return 1;
    }
    log(result === "unchanged" ? `plan already ${plan}` : `plan changed to ${plan}`);
    return 0;
  } catch {
    log("plan:set failed; nothing was changed");
    return 1;
  } finally {
    if (pool) await pool.end().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPlanSet(process.argv.slice(2)).then((code) => process.exit(code));
}
