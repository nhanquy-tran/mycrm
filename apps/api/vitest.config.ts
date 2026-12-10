import { configDefaults, defineProject } from "vitest/config";
// testkit.test.ts, merge-kit.test.ts and proposals-kit.test.ts are shared database helpers, not suites.
export default defineProject({
  test: { name: "api", environment: "node", exclude: [...configDefaults.exclude, "**/testkit.test.ts", "**/merge-kit.test.ts", "**/proposals-kit.test.ts", "**/undo-kit.test.ts", "**/extract-kit.test.ts", "**/review-kit.test.ts", "**/v1-kit.test.ts", "**/import-kit.test.ts", "**/apply-kit.test.ts", "**/summary-kit.test.ts", "**/hubspot-kit.test.ts", "**/transcript-kit.test.ts"] },
});
