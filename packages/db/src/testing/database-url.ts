export function requireDatabaseUrl(env: Record<string, string | undefined>): string | undefined {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (env.CI) throw new Error("DATABASE_URL is required in CI");
  return undefined;
}
