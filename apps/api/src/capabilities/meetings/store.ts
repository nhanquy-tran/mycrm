import type pg from "pg";

// stubs: the developer replaces these with the real implementations
const notImplemented = (pool: pg.Pool): never => {
  void pool;
  throw new Error("not implemented");
};

export async function storeTranscript(pool: pg.Pool): Promise<unknown> {
  return notImplemented(pool);
}

export async function getTranscript(pool: pg.Pool): Promise<unknown> {
  return notImplemented(pool);
}

export async function listTranscripts(pool: pg.Pool): Promise<unknown> {
  return notImplemented(pool);
}

export async function deleteTranscript(pool: pg.Pool): Promise<unknown> {
  return notImplemented(pool);
}

export type MeetingDeps = {
  storeTranscript?: typeof storeTranscript;
  deleteTranscript?: typeof deleteTranscript;
};
