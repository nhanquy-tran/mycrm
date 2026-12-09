import type { Job } from "./worker";

export const createTick: (jobs: Job[], onError: (job: string, err: unknown) => void) => () => Promise<void> = () => {
  throw new Error("not implemented");
};
