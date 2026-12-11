import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*", "apps/*", "apps/api/vitest.sweeps.config.ts", "scripts", "tests/contract"],
    coverage: {
      provider: "v8",
      include: ["apps/*/src/**", "packages/*/src/**"],
      exclude: ["**/*.test.ts", "**/*.test.tsx", "**/main.ts", "**/main.tsx", "**/test-setup.ts", "packages/db/src/testing/fixtures.ts"],
    },
  },
});
