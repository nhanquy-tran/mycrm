import { configDefaults, defineProject } from "vitest/config";
// testkit.test.ts and merge-kit.test.ts are shared database helpers for the entity-resolution tests, not suites.
export default defineProject({
  test: { name: "api", environment: "node", exclude: [...configDefaults.exclude, "**/testkit.test.ts", "**/merge-kit.test.ts"] },
});
