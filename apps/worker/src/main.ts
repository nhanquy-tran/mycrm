import { createPool, ping } from "@mycrm/db";
import { createCaptureRouter, pgCaptureStore, runReleaseTick, runSyncTick } from "@mycrm/api/capture";
import { runBackfillTick } from "@mycrm/api/onboarding";
import { loadWorkerConfig } from "./config";
import { createTick } from "./tick";
import type { Job } from "./worker";

const config = loadWorkerConfig(process.env);
const pool = createPool(config.databaseUrl);
const google = config.google;

const jobs: Job[] = [{ name: "db-ping", run: async () => void (await ping(pool)) }];
if (google) {
  jobs.push({
    name: "capture-sync",
    run: () => runSyncTick({ pool, encryptionKey: config.encryptionKey, google, fetch }),
  });
  jobs.push({
    name: "onboarding-backfill",
    run: () => runBackfillTick({ pool, encryptionKey: config.encryptionKey, google, fetch }),
  });
} else {
  console.warn("capture sync disabled: GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is not set");
}

const releaseStore = pgCaptureStore(
  pool,
  createCaptureRouter({ pool, env: process.env, encryptionKey: config.encryptionKey, fetch }),
);
jobs.push({ name: "capture-release", run: () => runReleaseTick({ pool, store: releaseStore }) });

const tick = createTick(jobs, (job, err) => console.error(job, err));
await tick();
setInterval(() => void tick(), 60_000);
console.warn("worker ready");
