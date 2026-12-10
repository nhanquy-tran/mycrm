import { defineConfig } from "vitest/config";

// The same projects as vitest.config.ts, with longer timeouts: instrumented code runs several times slower.
const dirs = ["packages/ai", "packages/db", "packages/shared", "apps/api", "apps/web", "apps/worker"];

export default defineConfig({
  test: {
    projects: [
      ...dirs.map((dir) => ({ extends: `./${dir}/vitest.config.ts`, root: dir, test: { testTimeout: 60_000, hookTimeout: 60_000 } })),
      { extends: "./scripts/vitest.config.mjs", root: "scripts", test: { testTimeout: 60_000, hookTimeout: 60_000 } },
    ],
  },
});
