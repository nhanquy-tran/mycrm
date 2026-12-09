import { runOnce, type Job } from "./worker";

export function createTick(jobs: Job[], onError: (job: string, err: unknown) => void): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await runOnce(jobs, onError);
    } finally {
      running = false;
    }
  };
}
