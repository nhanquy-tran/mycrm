/* eslint-disable @typescript-eslint/no-unused-vars -- stub until implemented */
export type WorkerConfig = {
  databaseUrl: string;
  encryptionKey: Buffer;
  google: { clientId: string; clientSecret: string } | null;
};

export function loadWorkerConfig(_env: Record<string, string | undefined>): WorkerConfig {
  throw new Error("not implemented");
}
