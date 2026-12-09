import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VAR = "TOKEN_ENCRYPTION_KEY";
const VERSION = "v1";

export function loadEncryptionKey(env: Record<string, string | undefined>): Buffer {
  const raw = env[VAR];
  if (!raw) throw new Error(`${VAR} is not set`);
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error(`${VAR} must be base64 of exactly 32 bytes`);
  return key;
}

export function encryptSecret(key: Buffer, plain: string, associatedData: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(associatedData));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), body].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function decryptSecret(key: Buffer, stored: string, associatedData: string): string {
  const [version, iv, tag, body, extra] = stored.split(".");
  if (version !== VERSION || !iv || !tag || body === undefined || extra !== undefined) {
    throw new Error("unsupported secret format");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(associatedData));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}
