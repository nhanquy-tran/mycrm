import type { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";

export type PlaybookSection = "audience" | "approach" | "stages";
export type PlaybookEntry = { section: PlaybookSection; version: number; body: string; updatedAt: string };
export type PlaybookEntries = Record<PlaybookSection, PlaybookEntry | null>;
export type PlaybookDeps = { pool: pg.Pool };

export const readPlaybook: (client: pg.PoolClient) => Promise<PlaybookEntries> = () => {
  throw new Error("not implemented");
};

export const seedStagesEntry: (client: pg.PoolClient, names: string[]) => Promise<void> = () => {
  throw new Error("not implemented");
};

export const playbookRoutes: (deps: PlaybookDeps) => Hono<AppEnv> = () => {
  throw new Error("not implemented");
};
