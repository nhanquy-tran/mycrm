import { test as base } from "@playwright/test";
import type pg from "pg";
import { createPool, seedWorkspace, signIn, type Role, type SeededWorkspace } from "./seed";

type TestFixtures = { role: Role; workspace: SeededWorkspace };
type WorkerFixtures = { db: pg.Pool };

// Using `workspace` gives the test a fresh random workspace and signs the page's browser context into it.
export const test = base.extend<TestFixtures, WorkerFixtures>({
  db: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const pool = createPool();
      await use(pool);
      await pool.end();
    },
    { scope: "worker" },
  ],
  role: ["admin", { option: true }],
  workspace: async ({ db, role, context }, use) => {
    const ws = await seedWorkspace(db, role);
    await signIn(context, db, ws.workspaceId, ws.user);
    await use(ws);
  },
});

export { expect } from "@playwright/test";
