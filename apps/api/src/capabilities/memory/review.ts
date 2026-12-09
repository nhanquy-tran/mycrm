/* eslint-disable @typescript-eslint/no-unused-vars -- stubs for the tests; the developer replaces them */
import type { AiRouter } from "@mycrm/ai";
import type { Actor } from "@mycrm/shared";
import type { Hono } from "hono";
import type pg from "pg";
import type { AppEnv } from "../../app";
import type { StoredProposal } from "../decisions";

export type ReviewInput = { workspaceId: string; actor: Actor; now?: Date };
export type ReviewResult = { status: "done" | "skipped" | "failed" | "already_running"; code: string | null; proposed: number };
export type ReviewOptions = { report?: (line: string) => void };
export type ClaimMode = "job" | "now";
export type ClaimedReview = { id: string; attempts: number };

const notImplemented = (): never => {
  throw new Error("not implemented");
};

/** Job mode when the actor is `system`, run-now mode for a person. */
export function runPlaybookReview(_pool: pg.Pool, _ai: AiRouter, _input: ReviewInput, _options?: ReviewOptions): Promise<ReviewResult> {
  return Promise.resolve(notImplemented());
}

export function runPlaybookReviewTick(_pool: pg.Pool, _ai: AiRouter, _options?: ReviewOptions & { now?: Date }): Promise<void> {
  return Promise.resolve(notImplemented());
}

/** One `insert ... on conflict` statement on the caller's workspace transaction; null when not due or held. */
export function claimReview(
  _client: pg.PoolClient,
  _input: { workspaceId: string; weekStart: string; mode: ClaimMode },
): Promise<ClaimedReview | null> {
  return Promise.resolve(notImplemented());
}

export function applyPlaybookProposal(_client: pg.PoolClient, _proposal: StoredProposal): Promise<void> {
  return Promise.resolve(notImplemented());
}

export function playbookReviewRoutes(_deps: { pool: pg.Pool; ai?: AiRouter }): Hono<AppEnv> {
  return notImplemented();
}
