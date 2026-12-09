import { serve } from "@hono/node-server";
import { createPool, ping } from "@mycrm/db";
import { createRemoteJWKSet } from "jose";
import { createApp } from "./app";
import { loadGoogleConfig, loadSessionConfig, readMode } from "./capabilities/workspaces";

const mode = readMode(process.env);
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const session = loadSessionConfig(process.env);
const pool = createPool(url);
const port = Number(process.env.PORT ?? 8080);
const googleConfig = loadGoogleConfig(process.env);
if (!googleConfig) console.warn("Google sign-in is off: set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and PUBLIC_URL");
const google = {
  config: googleConfig,
  fetch: globalThis.fetch,
  keys: createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")),
};
serve({ fetch: createApp({ dbReady: () => ping(pool), workspaces: { pool, session, mode }, google }).fetch, port });
console.warn(`api listening on ${port}`);
