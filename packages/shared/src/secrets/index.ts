export function loadEncryptionKey(env: Record<string, string | undefined>): Buffer {
  void env;
  throw new Error("not implemented");
}

export function encryptSecret(key: Buffer, plain: string, associatedData: string): string {
  void [key, plain, associatedData];
  throw new Error("not implemented");
}

export function decryptSecret(key: Buffer, stored: string, associatedData: string): string {
  void [key, stored, associatedData];
  throw new Error("not implemented");
}
