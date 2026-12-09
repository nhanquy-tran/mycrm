export type Job = { name: string; run: () => Promise<void> };

export async function runOnce(jobs: Job[], onError: (job: string, err: unknown) => void): Promise<number> {
  let ok = 0;
  for (const job of jobs) {
    try {
      await job.run();
      ok += 1;
    } catch (err) {
      onError(job.name, err);
    }
  }
  return ok;
}
