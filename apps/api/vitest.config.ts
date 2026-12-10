import { configDefaults, defineProject } from "vitest/config";
import { sweepFiles } from "./vitest.sweeps.config.ts";
// testkit.test.ts, merge-kit.test.ts and proposals-kit.test.ts are shared database helpers, not suites.
// Files that take the shared sweep lock run in the serial api-sweeps project (vitest.sweeps.config.ts).
export default defineProject({
  test: {
    name: "api",
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 30_000,
    exclude: [...configDefaults.exclude, ...sweepFiles, "**/testkit.test.ts", "**/merge-kit.test.ts", "**/proposals-kit.test.ts", "**/undo-kit.test.ts", "**/extract-kit.test.ts", "**/review-kit.test.ts", "**/v1-kit.test.ts", "**/import-kit.test.ts", "**/apply-kit.test.ts", "**/summary-kit.test.ts", "**/hubspot-kit.test.ts", "**/transcript-kit.test.ts"],
  },
});
