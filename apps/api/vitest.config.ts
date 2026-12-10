import { configDefaults, defineProject } from "vitest/config";
import { sweepFiles } from "./vitest.sweeps.config.ts";
// *.kit.test.ts files are shared test helpers, not suites: named *.test.ts so the factory and the WSP-03 scan treat them
// as test code. Files that take the shared sweep lock run in the serial api-sweeps project (vitest.sweeps.config.ts).
export default defineProject({
  test: {
    name: "api",
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 30_000,
    exclude: [...configDefaults.exclude, ...sweepFiles, "**/*.kit.test.ts"],
  },
});
