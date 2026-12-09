import { createPool, ping } from "@mycrm/db";
import { runSyncTick } from "@mycrm/api/capture";
import { loadWorkerConfig } from "./config";
import { runOnce } from "./worker";

const config = loadWorkerConfig(process.env);
const pool = createPool(config.databaseUrl);
const google = config.google;

let syncing = false;
const jobs = [{ name: "db-ping", run: async () => void (await ping(pool)) }];
if (google) {
  jobs.push({
    name: "capture-sync",
    run: async () => {
      if (syncing) return;
      syncing = true;
      try {
        await runSyncTick({ pool, encryptionKey: config.encryptionKey, google, fetch });
      } finally {
        syncing = false;
      }
    },
  });
} else {
  console.warn("capture sync disabled: GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is not set");
}

const tick = async () => {
  await runOnce(jobs, (job, err) => console.error(job, err));
};
await tick();
setInterval(() => void tick(), 60_000);
console.warn("worker ready");
