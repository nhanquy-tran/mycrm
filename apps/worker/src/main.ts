import { createPool, ping } from "@mycrm/db";
import { createCaptureRouter, pgCaptureStore, refreshAccessToken, runReleaseTick, runResolveTick, runSyncTick } from "@mycrm/api/capture";
import { recordRefusedSend } from "@mycrm/api/audit";
import { connectionHasScope, readRefreshToken } from "@mycrm/api/connections";
import { createGmailSender, runDeliveryTick } from "@mycrm/api/decisions";
import { InvalidAddressError, ItemNotFoundError, ItemNotReleasedError, NotAdmittedError, resolveReleasedItem } from "@mycrm/api/entity-resolution";
import { runSummariseTick } from "@mycrm/api/meetings";
import { purgeExpiredBatches, runHubspotSyncTick } from "@mycrm/api/import";
import { runPlaybookReviewTick } from "@mycrm/api/memory";
import { runBackfillTick } from "@mycrm/api/onboarding";
import { existingContactEmails, runDealProposeTick, runStageProposeTick } from "@mycrm/api/records";
import { loadWorkerConfig } from "./config";
import { extractBackfillJob } from "./jobs";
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

const ai = createCaptureRouter({ pool, env: process.env, encryptionKey: config.encryptionKey, fetch });
const releaseStore = pgCaptureStore(
  pool,
  ai,
  {
    resolver: async (workspaceId, itemId) => {
      const r = await resolveReleasedItem(pool, { workspaceId, itemId }, { ai, report: (line) => console.warn(line) });
      return r.extractionSkipped ? { extractionSkipped: r.extractionSkipped } : undefined;
    },
    isPermanent: (err) =>
      err instanceof InvalidAddressError || err instanceof ItemNotFoundError || err instanceof ItemNotReleasedError,
    isHeld: (err) => err instanceof NotAdmittedError,
  },
);
jobs.push({ name: "capture-release", run: () => runReleaseTick({ pool, store: releaseStore }) });
jobs.push({ name: "capture-resolve", run: () => runResolveTick({ pool, store: releaseStore }) });
jobs.push(extractBackfillJob({ pool, ai, report: (line) => console.warn(line) }));
jobs.push({ name: "deal-propose", run: () => runDealProposeTick({ pool, ai, report: (line) => console.warn(line) }) });
jobs.push({ name: "stage-propose", run: () => runStageProposeTick({ pool, ai, report: (line) => console.warn(line) }) });
jobs.push({ name: "meeting-summarise", run: () => runSummariseTick({ pool, ai, report: (line) => console.warn(line) }) });
jobs.push({ name: "memory-review", run: () => runPlaybookReviewTick(pool, ai, { report: (line) => console.warn(line) }) });

jobs.push({ name: "import-purge", run: async () => void (await purgeExpiredBatches(pool)) });
jobs.push({
  name: "hubspot-sync",
  run: () => runHubspotSyncTick({ pool, encryptionKey: config.encryptionKey, fetch, report: (line) => console.warn(line) }),
});

const refusalPool = createPool(config.databaseUrl, { max: 2, connectionTimeoutMillis: 2000 });
const sender = google
  ? createGmailSender({
      accessToken: async (workspaceId, userId) =>
        refreshAccessToken(
          { fetch, ...google },
          await readRefreshToken({ pool, encryptionKey: config.encryptionKey }, { workspaceId, userId }),
        ),
      fetch,
    })
  : undefined;
if (!sender) console.warn("outbound mail delivery disabled: GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is not set");
jobs.push({
  name: "outbound-mail",
  run: () =>
    runDeliveryTick(pool, {
      sender,
      hasScope: connectionHasScope,
      contactLookup: {
        contactEmails: existingContactEmails,
        recordRefusedSend: (ws, actor, reason) => recordRefusedSend(refusalPool, ws, actor, reason),
      },
      report: (line) => console.warn(line),
    }),
});

const tick =createTick(jobs, (job, err) => console.error(job, err));
await tick();
setInterval(() => void tick(), 60_000);
console.warn("worker ready");
