const env = process.env;

const webPort = env.MYCRM_WEB_PORT ?? "8090";
const dbPort = env.MYCRM_DB_PORT ?? "5432";
const dbPassword = env.POSTGRES_PASSWORD ?? "mycrm-dev-only";

// Defaults follow docker-compose.yml, so the same variables drive the stack and the journeys.
export const baseUrl = env.E2E_BASE_URL ?? `http://localhost:${webPort}`;
export const databaseUrl = env.E2E_DATABASE_URL ?? `postgres://mycrm:${encodeURIComponent(dbPassword)}@localhost:${dbPort}/mycrm`;
export const sessionSecret = env.SESSION_SECRET ?? "mycrm-dev-only-session-secret-0000";
