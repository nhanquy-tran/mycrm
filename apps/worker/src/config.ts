export type WorkerConfig = {
  databaseUrl: string;
  encryptionKey: Buffer;
  google: { clientId: string; clientSecret: string } | null;
};

export function loadWorkerConfig(env: Record<string, string | undefined>): WorkerConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  const raw = env.TOKEN_ENCRYPTION_KEY;
  const encryptionKey = raw ? Buffer.from(raw, "base64") : Buffer.alloc(0);
  if (encryptionKey.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  return { databaseUrl, encryptionKey, google: clientId && clientSecret ? { clientId, clientSecret } : null };
}
