import { configDefaults, defineProject } from "vitest/config";
// testkit.test.ts is a shared database helper for the entity-resolution tests, not a suite.
export default defineProject({ test: { name: "api", environment: "node", exclude: [...configDefaults.exclude, "**/testkit.test.ts"] } });
