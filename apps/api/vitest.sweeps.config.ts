import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { configDefaults, defineProject } from "vitest/config";

// A file that takes the shared sweep lock, directly or through a kit helper, runs a sweep over every workspace or
// owns rows such a sweep would read. These files run in this project: one at a time, after the parallel files, so they
// never wait on each other's lock and no sweep runs while another file's rows exist. Found by content, not listed by hand.
const marker = /mycrm-global-sweep|mycrm-test:connection-sweep|holdSweepLockPerTest|withSweepLock|useSummaryDb/;
const root = fileURLToPath(new URL(".", import.meta.url));

export const sweepFiles: string[] = readdirSync(`${root}src`, { recursive: true, encoding: "utf8" })
  .map((f) => `src/${f.replace(/\\/g, "/")}`)
  .filter((f) => /\.test\.tsx?$/.test(f) && !/(-kit|testkit)\.test\.ts$/.test(f) && marker.test(readFileSync(`${root}${f}`, "utf8")))
  .sort();

export default defineProject({
  test: {
    name: "api-sweeps",
    environment: "node",
    include: sweepFiles,
    exclude: [...configDefaults.exclude],
    fileParallelism: false,
    maxWorkers: 1,
    // one worker that keeps its module cache: the files share imports instead of loading the app once each
    isolate: false,
    sequence: { groupOrder: 1 },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
