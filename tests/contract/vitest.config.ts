import { defineProject } from "vitest/config";
// Runs the web clients against the real API app and database; kit.ts is a helper, not a suite.
export default defineProject({ test: { name: "contract", environment: "node" } });
