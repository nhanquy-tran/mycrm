import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, loadEncryptionKey } from "./index";

describe("secrets", () => {
  it("ONB-09 the API refuses to start without a valid TOKEN_ENCRYPTION_KEY", () => {
    const short = randomBytes(31).toString("base64");
    for (const env of [{}, { TOKEN_ENCRYPTION_KEY: short }, { TOKEN_ENCRYPTION_KEY: "" }]) {
      let message = "";
      try {
        loadEncryptionKey(env);
      } catch (e) {
        message = e instanceof Error ? e.message : String(e);
      }
      expect(message).toContain("TOKEN_ENCRYPTION_KEY");
      expect(message).not.toContain(short);
    }
    const good = randomBytes(32);
    expect(loadEncryptionKey({ TOKEN_ENCRYPTION_KEY: good.toString("base64") }).equals(good)).toBe(true);
  });

  it("ONB-03 a secret round-trips as v1 ciphertext bound to its associated data", () => {
    const key = randomBytes(32);
    const aad = "mailbox-refresh-token:ws-a:user-u";
    const stored = encryptSecret(key, "1//rt-abc", aad);
    expect(stored).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(stored).not.toContain("1//rt-abc");
    expect(encryptSecret(key, "1//rt-abc", aad)).not.toBe(stored); // random IV per value
    expect(decryptSecret(key, stored, aad)).toBe("1//rt-abc");
    expect(() => decryptSecret(key, stored, "mailbox-refresh-token:ws-b:user-u")).toThrow();
    expect(() => decryptSecret(randomBytes(32), stored, aad)).toThrow();
    const parts = stored.split(".");
    parts[3] = Buffer.from("tampered-bytes").toString("base64url");
    expect(() => decryptSecret(key, parts.join("."), aad)).toThrow();
  });
});
