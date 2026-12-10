// @ts-check
// Mutation testing for the high-risk modules. DB-backed tests need DATABASE_URL (see .github/workflows/mutation.yml).
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  testRunner: "vitest",
  vitest: { configFile: "vitest.stryker.config.ts", related: true },
  checkers: ["typescript"],
  tsconfigFile: "tsconfig.stryker.json",
  typescriptChecker: { prioritizePerformanceOverAccuracy: true },
  mutate: [
    "apps/api/src/capabilities/decisions/admit.ts",
    "apps/api/src/capabilities/evidence/store.ts",
    "apps/api/src/capabilities/evidence/field-evidence.ts",
    "apps/api/src/capabilities/evidence/person-edited.ts",
    "apps/api/src/capabilities/memory/store.ts",
    "packages/ai/src/router/run.ts",
    "packages/ai/src/router/validate.ts",
    "packages/ai/src/router/registry.ts",
    "packages/ai/src/router/delimit.ts",
    "apps/api/src/capabilities/import/csv.ts",
  ],
  ignorePatterns: [".factory", "coverage", "reports", "dist"],
  ignoreStatic: true,
  incremental: true,
  incrementalFile: "reports/stryker-incremental.json",
  reporters: ["html", "json", "clear-text", "progress"],
  htmlReporter: { fileName: "reports/mutation/mutation.html" },
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  thresholds: { high: 80, low: 60, break: null },
  timeoutMS: 30_000,
  dryRunTimeoutMinutes: 30,
};

export default config;
